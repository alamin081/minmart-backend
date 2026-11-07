/**
 * ============================================================
 * AUTH-1 — mobile auth next to the web cookie transport (e2e)
 * ============================================================
 *
 * REAL: AuthenticationController, AuthenticationService (incl. the B7
 * in-memory LoginAttemptsService), JwtService with real signatures,
 * JwtAuthGuard and CsrfGuard as global guards, cookie-parser, the
 * main.ts ValidationPipe, GlobalExceptionFilter, ResponseInterceptor and
 * CustomerViewInterceptor, and TrackingGateway's handshake.
 *
 * DOUBLES (in memory, no database): users, password hashing, the
 * session store and the access-token blacklist. The session double keeps
 * the rotation contract of SessionsService.rotateSession (compare-and-set
 * on the token hash, a 15 s grace window, reuse → whole family revoked);
 * the real SQL is covered by test/integration/sessions-rotation.int-spec.ts.
 *
 * Env: cookie transport ON and LEGACY_COOKIE_CUTOVER_AT in the PAST — the
 * production state since 2026-11-06.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { Controller, Get, INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'crypto';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';

import { AuthenticationController } from '../src/authentication/authentication.controller';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AccountRecoveryService } from '../src/authentication/account-recovery.service';
import { HashingProvider } from '../src/authentication/provider/hashing.provider';
import { UsersService } from '../src/users/users.service';
import { EmailService } from '../src/email/email.service';
import { SessionsService } from '../src/sessions/sessions.service';
import { TokenBlacklistService } from '../src/sessions/token-blacklist.service';
import { CreateSessionParams, SessionState } from '../src/sessions/sessions.service';
import { REFRESH_GRACE_SECONDS, RotationOutcome, SESSION_LIFETIMES, SessionDeviceType } from '../src/sessions/session.constants';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { CsrfGuard } from '../src/common/guards/csrf.guard';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { CustomerViewInterceptor } from '../src/common/interceptors/customer-view.interceptor';
import { Public } from '../src/common/decorators/public.decorator';
import { CurrentUser } from '../src/common/decorators/current-user.decorator';
import { TrackingGateway } from '../src/tracking/tracking.gateway';
import { DeliveryAccessService } from '../src/delivery/delivery-access.service';
import { Role } from '../src/common/enums/role.enum';
import { AccountStatus } from '../src/common/enums/account-status.enum';

// ─── env ────────────────────────────────────────────────────────
const ENV_KEYS = ['AUTH_COOKIE_TRANSPORT', 'LEGACY_COOKIE_CUTOVER_AT', 'NODE_ENV', 'COOKIE_SECURE'] as const;
const savedEnv: Record<string, string | undefined> = {};
const PAST = '2026-11-06T00:00:00+06:00';

const CONFIG: Record<string, string> = {
  JWT_SECRET: 'auth1-access-secret',
  JWT_REFRESH_SECRET: 'auth1-refresh-secret',
  JWT_ACCESS_EXPIRY: '10m',
  JWT_REFRESH_EXPIRY: '7d',
  LEGACY_TOKEN_SUNSET_AT: PAST,
};

// ─── users (test fixtures; no real accounts) ────────────────────
interface FakeUser {
  id: number;
  phone: string;
  password: string;
  full_name: string;
  email: string | null;
  role: Role;
  status: AccountStatus;
}
const PASSWORD = 'Correct-Horse-9';
const USERS: FakeUser[] = [
  { id: 1, phone: '01710000001', password: `h:${PASSWORD}`, full_name: 'Test Customer', email: null, role: Role.USER, status: AccountStatus.ACTIVE },
  { id: 2, phone: '01710000002', password: `h:${PASSWORD}`, full_name: 'Test Manager', email: null, role: Role.MANAGER, status: AccountStatus.ACTIVE },
  { id: 3, phone: '01710000003', password: `h:${PASSWORD}`, full_name: 'Test Admin', email: null, role: Role.ADMIN, status: AccountStatus.ACTIVE },
  { id: 4, phone: '01710000004', password: `h:${PASSWORD}`, full_name: 'Suspended', email: null, role: Role.USER, status: AccountStatus.SUSPENDED },
  { id: 5, phone: '01710000005', password: `h:${PASSWORD}`, full_name: 'Inactive', email: null, role: Role.USER, status: AccountStatus.INACTIVE },
  { id: 6, phone: '01710000006', password: `h:${PASSWORD}`, full_name: 'Rider', email: null, role: Role.DELIVERY_AGENT, status: AccountStatus.ACTIVE },
];
const CUSTOMER = USERS[0];
const MANAGER = USERS[1];

// ─── in-memory session store (SessionsService contract) ─────────
interface Row {
  id: string;
  userId: number;
  hash: string;
  prevHash: string | null;
  rotatedAt: number | null;
  family: string;
  deviceType: SessionDeviceType;
  appVersion: string | null;
  deviceInfo: string | null;
  revoked: boolean;
  expired: boolean;
}
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

class FakeSessions {
  rows = new Map<string, Row>();
  async createSession(p: CreateSessionParams) {
    this.rows.set(p.sessionId, {
      id: p.sessionId, userId: p.userId, hash: sha(p.refreshToken), prevHash: null, rotatedAt: null,
      family: p.sessionId, deviceType: p.deviceType, appVersion: p.appVersion ?? null, deviceInfo: p.deviceInfo,
      revoked: false, expired: false,
    });
  }
  private live(r?: Row) { return !!r && !r.revoked && !r.expired; }
  async getDeviceType(id: string) { return this.rows.get(id)?.deviceType ?? null; }
  async getSessionState(id: string): Promise<SessionState> {
    const r = this.rows.get(id);
    if (!r) return 'missing';
    if (r.revoked) return 'revoked';
    return r.expired ? 'expired' : 'live';
  }
  async isSessionActive(id: string) { return this.live(this.rows.get(id)); }
  async rotateSession(id: string, presented: string, next: string) {
    const r = this.rows.get(id);
    if (!r) return RotationOutcome.INVALID;
    if (this.live(r) && r.hash === sha(presented)) {
      r.prevHash = r.hash; r.hash = sha(next); r.rotatedAt = Date.now();
      return RotationOutcome.ROTATED;
    }
    if (r.prevHash !== sha(presented)) return RotationOutcome.INVALID;
    if (r.rotatedAt !== null && Date.now() - r.rotatedAt < REFRESH_GRACE_SECONDS * 1000) {
      return this.live(r) ? RotationOutcome.GRACE : RotationOutcome.INVALID;
    }
    for (const s of this.rows.values()) if (s.family === r.family) s.revoked = true;
    return RotationOutcome.REUSE_DETECTED;
  }
  async revokeSession(id: string) { const r = this.rows.get(id); if (r) r.revoked = true; }
  async revokeAllUserSessions(userId: number) {
    let n = 0;
    for (const r of this.rows.values()) if (r.userId === userId && !r.revoked) { r.revoked = true; n++; }
    return n;
  }
  forUser(userId: number) { return [...this.rows.values()].filter((r) => r.userId === userId); }
}

/** A public catalog-like route: proves who a token is on a @Public() route (T0) and that cost_price is stripped. */
@Controller('probe')
class ProbeController {
  @Public()
  @Get('public')
  open(@CurrentUser() user?: { role?: string }) {
    return { viewer_role: user?.role ?? null, variants: [{ id: 1, price: 80, cost_price: 55 }] };
  }
}

// ─── helpers ────────────────────────────────────────────────────
type Res = { headers: Record<string, unknown>; body: any; status: number };
const setCookies = (res: Res): string[] => (res.headers['set-cookie'] as string[] | undefined) ?? [];
const cookieValue = (res: Res, name: string) =>
  setCookies(res).find((c) => c.startsWith(`${name}=`))?.split(';')[0].split('=').slice(1).join('=');
const jwtExpDays = (jwt: string) => {
  const { exp, iat } = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as { exp: number; iat: number };
  return Math.round((exp - iat) / 86400);
};
const ANDROID = { 'X-Client-Platform': 'android', 'X-App-Version': '0.1.0', 'User-Agent': 'okhttp/4.12.0' };
const IOS = { 'X-Client-Platform': 'ios', 'X-App-Version': '0.1.0', 'User-Agent': 'MinMart/1 CFNetwork/1494.0.7 Darwin/23.4.0' };
const CHROME = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' };

describe('AUTH-1 — mobile auth (e2e)', () => {
  let app: INestApplication;
  let sessions: FakeSessions;
  let blacklisted: Set<string>;
  let jwt: JwtService;
  let config: ConfigService;
  let createUser: jest.Mock;

  beforeAll(() => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  });
  afterAll(() => {
    for (const k of ENV_KEYS) if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
  });

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_COOKIE_TRANSPORT = 'true';
    process.env.LEGACY_COOKIE_CUTOVER_AT = PAST;
    delete process.env.COOKIE_SECURE;

    sessions = new FakeSessions();
    blacklisted = new Set();
    jwt = new JwtService({});
    config = new ConfigService(CONFIG);
    createUser = jest.fn(async (u: Partial<FakeUser>) => ({ ...u, id: 50 }));

    const users = {
      findByPhone: jest.fn(async (phone: string) => USERS.find((u) => u.phone === phone) ?? null),
      findById: jest.fn(async (id: number) => {
        const u = USERS.find((x) => x.id === id) ?? (id === 50 ? { id: 50, phone: '01710000050', role: Role.USER, status: AccountStatus.ACTIVE } : null);
        if (!u) throw new UnauthorizedException('not found');
        return u;
      }),
      create: createUser,
      updateRefreshToken: jest.fn(),
    };
    const hashing = {
      hashpassword: jest.fn(async (p: string) => `h:${p}`),
      comparePassword: jest.fn(async (p: string, h: string) => h === `h:${p}`),
    };
    const blacklist = {
      isBlacklisted: jest.fn(async (j: string) => blacklisted.has(j)),
      blacklist: jest.fn(async (j: string) => { blacklisted.add(j); }),
      blacklistToken: jest.fn(async (j: string) => { blacklisted.add(j); }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController, ProbeController],
      providers: [
        AuthenticationService,
        { provide: UsersService, useValue: users },
        { provide: HashingProvider, useValue: hashing },
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: config },
        { provide: EmailService, useValue: { sendWelcomeEmail: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: SessionsService, useValue: sessions },
        { provide: TokenBlacklistService, useValue: blacklist },
        { provide: AccountRecoveryService, useValue: { setOwnPassword: jest.fn() } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
      ],
    })
      .overrideGuard(RefreshSessionThrottleGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AccountRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalInterceptors(new ResponseInterceptor(), new CustomerViewInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const login = (user: FakeUser, headers: Record<string, string> = {}, password = PASSWORD) =>
    http().post('/api/v1/auth/login').set(headers).send({ phone: user.phone, password });
  const refresh = (token: string, headers: Record<string, string> = {}) =>
    http().post('/api/v1/auth/refresh').set(headers).send({ refresh_token: token });

  // ═════════════════════════════════════════════════════════════
  describe('mobile session lifecycle (after the cutover)', () => {
    it.each([['android', ANDROID, 'MinMart Android 0.1.0'], ['ios', IOS, 'MinMart iOS 0.1.0']])(
      '%s: login → no cookies, tokens in the body, session stored as %s with the app version and a readable name',
      async (platform, headers, label) => {
        const res = await login(CUSTOMER, headers).expect(200);
        expect(setCookies(res)).toEqual([]);
        expect(res.body.data.access_token).toEqual(expect.any(String));
        expect(res.body.data.refresh_token).toEqual(expect.any(String));
        const [row] = sessions.forUser(CUSTOMER.id);
        expect(row.deviceType).toBe(platform);
        expect(row.appVersion).toBe('0.1.0');
        expect(row.deviceInfo).toBe(label);
        // The refresh JWT lives as long as the mobile idle window (30 d), not the web 7 d.
        expect(jwtExpDays(res.body.data.refresh_token)).toBe(SESSION_LIFETIMES[platform as SessionDeviceType].idleDays);
      },
    );

    it('login → refresh (body) → refresh again → me → logout → logout-all, never a Set-Cookie', async () => {
      const first = (await login(CUSTOMER, ANDROID).expect(200)).body.data;

      const r1 = await refresh(first.refresh_token, ANDROID).expect(200);
      expect(setCookies(r1)).toEqual([]);
      expect(r1.body.data).toMatchObject({ rotated: true, access_token: expect.any(String), refresh_token: expect.any(String) });
      expect(jwtExpDays(r1.body.data.refresh_token)).toBe(30);

      const r2 = await refresh(r1.body.data.refresh_token, ANDROID).expect(200);
      expect(r2.body.data.rotated).toBe(true);

      const me = await http().get('/api/v1/auth/me').set(ANDROID).set('Authorization', `Bearer ${r2.body.data.access_token}`);
      // me() reads the user row; the double answers for the customer.
      expect([200]).toContain(me.status);

      const out = await http().post('/api/v1/auth/logout').set(ANDROID).set('Authorization', `Bearer ${r2.body.data.access_token}`).expect(200);
      expect(setCookies(out)).toEqual([]);
      expect(sessions.forUser(CUSTOMER.id)[0].revoked).toBe(true);

      // The access token used for logout is dead at once (blacklist) …
      const after = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${r2.body.data.access_token}`).expect(401);
      expect(after.body.code).toBe('SESSION_REVOKED');
      // … and so is the refresh token.
      const dead = await refresh(r2.body.data.refresh_token, ANDROID).expect(401);
      expect(dead.body.code).toBe('SESSION_REVOKED');

      const again = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const all = await http().post('/api/v1/auth/logout-all').set(ANDROID).set('Authorization', `Bearer ${again.access_token}`).expect(200);
      expect(setCookies(all)).toEqual([]);
      expect(sessions.forUser(CUSTOMER.id).every((r) => r.revoked)).toBe(true);
    });

    it('refresh works even without the platform header — the stored session decides', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const res = await refresh(t.refresh_token).expect(200);
      expect(res.body.data.rotated).toBe(true);
      expect(setCookies(res)).toEqual([]);
    });

    it('grace window: a retry with the just-rotated token → 200 rotated:false, nothing issued', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      await refresh(t.refresh_token, ANDROID).expect(200);
      const retry = await refresh(t.refresh_token, ANDROID).expect(200);
      expect(retry.body.data).toEqual({ message: 'Token already rotated', rotated: false });
      expect(setCookies(retry)).toEqual([]);
    });

    it('reuse after the grace window → 401 SESSION_REVOKED (generic) and the family is revoked', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const r1 = (await refresh(t.refresh_token, ANDROID).expect(200)).body.data;
      sessions.forUser(CUSTOMER.id)[0].rotatedAt = Date.now() - (REFRESH_GRACE_SECONDS + 1) * 1000;
      const reuse = await refresh(t.refresh_token, ANDROID).expect(401);
      expect(reuse.body).toMatchObject({ message: 'Invalid or revoked session', code: 'SESSION_REVOKED' });
      // The legitimate holder is out too: the session is gone.
      const legit = await refresh(r1.refresh_token, ANDROID).expect(401);
      expect(legit.body.code).toBe('SESSION_REVOKED');
    });

    it('a stale mm_rt cookie on a mobile request is ignored: 200 from the body, no AMBIGUOUS, no Set-Cookie', async () => {
      const web = (await login(CUSTOMER, CHROME).expect(200));
      const staleCookie = cookieValue(web, 'mm_rt')!;
      const mobile = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const res = await refresh(mobile.refresh_token, ANDROID).set('Cookie', `mm_rt=${staleCookie}`).expect(200);
      expect(res.body.data.rotated).toBe(true);
      expect(setCookies(res)).toEqual([]);
      // The web session behind the cookie was not touched.
      const webRow = sessions.forUser(CUSTOMER.id).find((r) => r.deviceType === 'web')!;
      expect(webRow.prevHash).toBeNull();
    });

    it('an expired session → 401 SESSION_EXPIRED; an expired refresh JWT → 401 SESSION_EXPIRED', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      sessions.forUser(CUSTOMER.id)[0].expired = true;
      expect((await refresh(t.refresh_token, ANDROID).expect(401)).body.code).toBe('SESSION_EXPIRED');

      const t2 = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const sid = (JSON.parse(Buffer.from(t2.refresh_token.split('.')[1], 'base64url').toString()) as { sid: string }).sid;
      const expiredJwt = jwt.sign(
        { sub: CUSTOMER.id, sid, jti: randomUUID(), typ: 'refresh', ver: 1, exp: Math.floor(Date.now() / 1000) - 10 },
        { secret: CONFIG.JWT_REFRESH_SECRET },
      );
      expect((await refresh(expiredJwt, ANDROID).expect(401)).body.code).toBe('SESSION_EXPIRED');
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('web is unchanged', () => {
    it('login without the header sets mm_rt + mm_csrf and (after the cutover) no refresh_token in the body', async () => {
      const res = await login(CUSTOMER, CHROME).expect(200);
      expect(cookieValue(res, 'mm_rt')).toEqual(expect.any(String));
      expect(cookieValue(res, 'mm_csrf')).toEqual(expect.any(String));
      expect(res.body.data.refresh_token).toBeUndefined();
      expect(sessions.forUser(CUSTOMER.id)[0]).toMatchObject({ deviceType: 'web', appVersion: null, deviceInfo: 'Chrome 130 on Windows NT 10.0' });
    });

    it('an unknown platform value is web', async () => {
      await login(CUSTOMER, { 'X-Client-Platform': 'windows-phone' }).expect(200);
      expect(sessions.forUser(CUSTOMER.id)[0].deviceType).toBe('web');
    });

    it('cookie + X-CSRF-Token refresh works and rotates the cookie', async () => {
      const res = await login(CUSTOMER, CHROME).expect(200);
      const rt = cookieValue(res, 'mm_rt')!;
      const csrf = cookieValue(res, 'mm_csrf')!;
      const r = await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${rt}; mm_csrf=${csrf}`).set('X-CSRF-Token', csrf).send({}).expect(200);
      expect(cookieValue(r, 'mm_rt')).toEqual(expect.any(String));
      expect(r.body.data.refresh_token).toBeUndefined();
    });

    it('cookie without X-CSRF-Token → 403 CSRF_TOKEN_INVALID (also with a mobile header)', async () => {
      const res = await login(CUSTOMER, CHROME).expect(200);
      const rt = cookieValue(res, 'mm_rt')!;
      for (const headers of [{}, ANDROID]) {
        const r = await http().post('/api/v1/auth/refresh').set(headers).set('Cookie', `mm_rt=${rt}`).send({}).expect(403);
        expect(r.body).toMatchObject({ message: 'CSRF_TOKEN_INVALID', code: 'CSRF_TOKEN_INVALID' });
      }
    });

    it('a web session refreshing from the body → 401 BODY_TRANSPORT_RETIRED', async () => {
      const res = await login(CUSTOMER, CHROME).expect(200);
      const r = await refresh(cookieValue(res, 'mm_rt')!).expect(401);
      expect(r.body).toMatchObject({ message: 'BODY_TRANSPORT_RETIRED', code: 'BODY_TRANSPORT_RETIRED' });
    });

    it('a web session pretending to be an app (X-Client-Platform: android) is still refused, and nothing rotates', async () => {
      const res = await login(CUSTOMER, CHROME).expect(200);
      const rt = cookieValue(res, 'mm_rt')!;
      for (const headers of [ANDROID, IOS]) {
        const r = await refresh(rt, headers).expect(401);
        expect(r.body.code).toBe('BODY_TRANSPORT_RETIRED');
      }
      expect(sessions.forUser(CUSTOMER.id)[0].prevHash).toBeNull();
    });

    it('cookie + a different body token (web) → 400 AMBIGUOUS_TOKEN_TRANSPORT', async () => {
      const a = cookieValue(await login(CUSTOMER, CHROME).expect(200), 'mm_rt')!;
      const b = cookieValue(await login(CUSTOMER, CHROME).expect(200), 'mm_rt')!;
      const r = await refresh(b).set('Cookie', `mm_rt=${a}`).expect(400);
      expect(r.body.code).toBe('AMBIGUOUS_TOKEN_TRANSPORT');
    });

    it('no token at all → 401 NO_REFRESH_TOKEN', async () => {
      const r = await http().post('/api/v1/auth/refresh').send({}).expect(401);
      expect(r.body.code).toBe('NO_REFRESH_TOKEN');
    });

    it('web logout still clears the cookies', async () => {
      const t = (await login(CUSTOMER, CHROME).expect(200)).body.data;
      const out = await http().post('/api/v1/auth/logout').set('Authorization', `Bearer ${t.access_token}`).expect(200);
      expect(setCookies(out).some((c) => c.startsWith('mm_rt=;'))).toBe(true);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('mobile is for customers only (MOBILE_CUSTOMER_ONLY)', () => {
    it.each([['MANAGER', USERS[1]], ['ADMIN', USERS[2]], ['DELIVERY_AGENT', USERS[5]]])(
      '%s on android → 403 MOBILE_CUSTOMER_ONLY, no session, no cookie',
      async (_role, user) => {
        const r = await login(user, ANDROID).expect(403);
        expect(r.body.code).toBe('MOBILE_CUSTOMER_ONLY');
        expect(r.body.data).toBeNull();
        expect(setCookies(r)).toEqual([]);
        expect(sessions.forUser(user.id)).toHaveLength(0);
      },
    );

    it('the same staff account still signs in on the web', async () => {
      await login(MANAGER, CHROME).expect(200);
      expect(sessions.forUser(MANAGER.id)[0].deviceType).toBe('web');
    });

    it('a wrong password for staff on mobile is the ordinary 401 INVALID_CREDENTIALS (role not revealed)', async () => {
      const r = await login(MANAGER, ANDROID, 'wrong-password-1').expect(401);
      expect(r.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('mobile signup creates a customer session (always Role.USER)', async () => {
      const r = await http().post('/api/v1/auth/signup').set(ANDROID)
        .send({ phone: '01710000050', password: PASSWORD, full_name: 'New Customer' }).expect(201);
      expect(setCookies(r)).toEqual([]);
      expect(r.body.data.refresh_token).toEqual(expect.any(String));
      expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ role: Role.USER }));
      expect(sessions.forUser(50)[0].deviceType).toBe('android');
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('stable error codes', () => {
    it('INVALID_CREDENTIALS (message unchanged)', async () => {
      const r = await login(CUSTOMER, ANDROID, 'nope-nope-1').expect(401);
      expect(r.body).toMatchObject({ message: 'Invalid phone or password', code: 'INVALID_CREDENTIALS', errorCode: '401' });
    });

    it('ACCOUNT_SUSPENDED / ACCOUNT_INACTIVE (messages unchanged)', async () => {
      expect((await login(USERS[3], ANDROID).expect(403)).body).toMatchObject({ message: 'Account has been suspended', code: 'ACCOUNT_SUSPENDED' });
      expect((await login(USERS[4], ANDROID).expect(403)).body).toMatchObject({ message: 'Account is inactive', code: 'ACCOUNT_INACTIVE' });
    });

    it('VALIDATION_FAILED', async () => {
      const r = await http().post('/api/v1/auth/login').set(ANDROID).send({ phone: 'x' }).expect(400);
      expect(r.body).toMatchObject({ message: 'Validation failed', code: 'VALIDATION_FAILED' });
      expect(Array.isArray(r.body.errors)).toBe(true);
    });

    it('TOKEN_MISSING / TOKEN_INVALID / TOKEN_EXPIRED on a protected route', async () => {
      expect((await http().get('/api/v1/auth/me').expect(401)).body.code).toBe('TOKEN_MISSING');
      expect((await http().get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401)).body.code).toBe('TOKEN_INVALID');
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const { sid } = JSON.parse(Buffer.from(t.access_token.split('.')[1], 'base64url').toString()) as { sid: string };
      const expired = jwt.sign(
        { sub: CUSTOMER.id, phone: CUSTOMER.phone, role: Role.USER, sid, jti: randomUUID(), typ: 'access', ver: 1, exp: Math.floor(Date.now() / 1000) - 5 },
        { secret: CONFIG.JWT_SECRET },
      );
      const r = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
      expect(r.body).toMatchObject({ message: 'Invalid or expired token', code: 'TOKEN_EXPIRED' });
    });

    it('SESSION_REVOKED / SESSION_EXPIRED on a protected route', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const row = sessions.forUser(CUSTOMER.id)[0];
      row.expired = true;
      expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.access_token}`).expect(401)).body.code).toBe('SESSION_EXPIRED');
      row.revoked = true;
      expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.access_token}`).expect(401)).body.code).toBe('SESSION_REVOKED');
    });

    it('a refresh token presented as an access token → TOKEN_INVALID', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const r = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.refresh_token}`).expect(401);
      expect(r.body.code).toBe('TOKEN_INVALID');
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('T0 behaviour with a mobile token', () => {
    it('a public route sees the mobile customer, and cost_price is stripped', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const r = await http().get('/api/v1/probe/public').set(ANDROID).set('Authorization', `Bearer ${t.access_token}`).expect(200);
      expect(r.body.data.viewer_role).toBe(Role.USER);
      expect(JSON.stringify(r.body)).not.toContain('cost_price');
    });

    it('a bad token on a public route is anonymous, not 401', async () => {
      const r = await http().get('/api/v1/probe/public').set('Authorization', 'Bearer junk').expect(200);
      expect(r.body.data.viewer_role).toBeNull();
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('WebSocket /tracking handshake with a mobile token', () => {
    function gateway() {
      return new TrackingGateway(
        {} as never,
        new DeliveryAccessService({ query: jest.fn().mockResolvedValue([]) } as never),
        jwt,
        config,
        sessions as never,
        { isBlacklisted: async (j: string) => blacklisted.has(j) } as never,
      );
    }
    const socket = (token: string) => ({
      id: 'sock-1', data: {} as Record<string, unknown>, disconnect: jest.fn(),
      handshake: { headers: {}, auth: { token } },
    });

    it('auth: { token } with a mobile access token is accepted', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      const s = socket(t.access_token);
      await gateway().handleConnection(s as never);
      expect(s.disconnect).not.toHaveBeenCalled();
      expect(s.data.user).toMatchObject({ sub: CUSTOMER.id, role: Role.USER });
    });

    it('…and refused once the mobile session is logged out', async () => {
      const t = (await login(CUSTOMER, ANDROID).expect(200)).body.data;
      await http().post('/api/v1/auth/logout').set(ANDROID).set('Authorization', `Bearer ${t.access_token}`).expect(200);
      const s = socket(t.access_token);
      await gateway().handleConnection(s as never);
      expect(s.disconnect).toHaveBeenCalled();
    });
  });
});
