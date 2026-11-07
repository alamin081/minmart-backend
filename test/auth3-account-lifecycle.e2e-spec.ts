/**
 * ============================================================
 * AUTH-3 — account deletion and phone-based forgot-password (e2e)
 * ============================================================
 *
 * REAL: AuthenticationController, AccountDeletionController,
 * AuthenticationService, UsersService (the anonymisation core), JwtService
 * with real signatures, JwtAuthGuard and CsrfGuard as global guards,
 * cookie-parser, the main.ts ValidationPipe, GlobalExceptionFilter and
 * ResponseInterceptor.
 *
 * DOUBLES (in memory, no database): the users and orders repositories
 * (the anonymisation transaction records its SQL instead of running it;
 * the SQL itself is asserted in src/users/tests/account-anonymize.spec.ts),
 * password hashing, the session store, the access-token blacklist, e-mail
 * and the audit log.
 *
 * Env: cookie transport ON and LEGACY_COOKIE_CUTOVER_AT in the PAST — the
 * production state since 2026-11-06.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';

import { AuthenticationController } from '../src/authentication/authentication.controller';
import { AccountDeletionController } from '../src/authentication/account-deletion.controller';
import { AuthenticationService, FORGOT_PASSWORD_PHONE_MESSAGE } from '../src/authentication/authentication.service';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AccountRecoveryService } from '../src/authentication/account-recovery.service';
import { HashingProvider } from '../src/authentication/provider/hashing.provider';
import { UsersService, deletedAccountPhone } from '../src/users/users.service';
import { User } from '../src/users/entities/user.entity';
import { Order } from '../src/orders/entities/order.entity';
import { AuditService } from '../src/audit/audit.service';
import { UserAddressesService } from '../src/user-addresses/user-addresses.service';
import { EmailService } from '../src/email/email.service';
import { SessionsService, CreateSessionParams, SessionState } from '../src/sessions/sessions.service';
import { TokenBlacklistService } from '../src/sessions/token-blacklist.service';
import { RotationOutcome, SessionDeviceType, SessionRevocationReason } from '../src/sessions/session.constants';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { CsrfGuard } from '../src/common/guards/csrf.guard';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { Role } from '../src/common/enums/role.enum';
import { AccountStatus } from '../src/common/enums/account-status.enum';

const ENV_KEYS = ['AUTH_COOKIE_TRANSPORT', 'LEGACY_COOKIE_CUTOVER_AT', 'NODE_ENV', 'COOKIE_SECURE'] as const;
const savedEnv: Record<string, string | undefined> = {};
const PAST = '2026-11-06T00:00:00+06:00';
const CONFIG: Record<string, string> = {
  JWT_SECRET: 'auth3-access-secret',
  JWT_REFRESH_SECRET: 'auth3-refresh-secret',
  JWT_ACCESS_EXPIRY: '10m',
  JWT_REFRESH_EXPIRY: '7d',
  LEGACY_TOKEN_SUNSET_AT: PAST,
  FRONTEND_URL: 'https://web.test',
};

// ─── users (test fixtures; no real accounts) ────────────────────
interface Row {
  id: number;
  phone: string;
  password: string;
  full_name: string | null;
  email: string | null;
  role: Role;
  status: AccountStatus;
  address?: string | null;
  deleted_at?: Date | null;
  [k: string]: unknown;
}
const PASSWORD = 'Correct-Horse-9';
const fixtures = (): Row[] => [
  { id: 1, phone: '01710000001', password: `h:${PASSWORD}`, full_name: 'Phone Only', email: null, role: Role.USER, status: AccountStatus.ACTIVE, address: 'Dhaka' },
  { id: 2, phone: '01710000002', password: `h:${PASSWORD}`, full_name: 'Test Manager', email: null, role: Role.MANAGER, status: AccountStatus.ACTIVE },
  { id: 3, phone: '01710000003', password: `h:${PASSWORD}`, full_name: 'With Mail', email: 'mail@example.test', role: Role.USER, status: AccountStatus.ACTIVE },
  { id: 4, phone: '01710000004', password: `h:${PASSWORD}`, full_name: 'Busy', email: null, role: Role.USER, status: AccountStatus.ACTIVE },
];

/** Minimal TypeORM Repository<User> double: where on id/phone/email, soft delete honoured. */
class FakeUserRepo {
  queries: string[] = [];
  constructor(public rows: Row[]) {}
  private match(where: Record<string, unknown>, withDeleted = false) {
    return this.rows.find(
      (r) => (withDeleted || !r.deleted_at) && Object.entries(where).every(([k, v]) => r[k] === v),
    ) ?? null;
  }
  findOne = jest.fn(async (o: { where: Record<string, unknown>; withDeleted?: boolean }) => {
    const r = this.match(o.where, o.withDeleted);
    return r ? { ...r } : null;
  });
  create = (d: Partial<Row>) => ({ ...d });
  save = jest.fn(async (u: Row) => {
    const row = { ...u, id: u.id ?? Math.max(...this.rows.map((r) => r.id)) + 1, status: u.status ?? AccountStatus.ACTIVE, role: u.role ?? Role.USER };
    this.rows.push(row);
    return { ...row };
  });
  update = jest.fn(async (id: number, patch: Partial<Row>) => void Object.assign(this.rows.find((r) => r.id === id)!, patch));
  manager = {
    transaction: async (cb: (m: unknown) => Promise<void>) =>
      cb({
        update: async (_e: unknown, where: { id: number }, patch: Partial<Row>) =>
          void Object.assign(this.rows.find((r) => r.id === where.id)!, patch),
        query: async (sql: string) => void this.queries.push(sql),
      }),
  };
}

// ─── in-memory session store (SessionsService contract) ─────────
interface Session { id: string; userId: number; hash: string; deviceType: SessionDeviceType; revoked: boolean; reason?: string }
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
class FakeSessions {
  rows = new Map<string, Session>();
  async createSession(p: CreateSessionParams) {
    this.rows.set(p.sessionId, { id: p.sessionId, userId: p.userId, hash: sha(p.refreshToken), deviceType: p.deviceType, revoked: false });
  }
  async getDeviceType(id: string) { return this.rows.get(id)?.deviceType ?? null; }
  async getSessionState(id: string): Promise<SessionState> {
    const r = this.rows.get(id);
    return !r ? 'missing' : r.revoked ? 'revoked' : 'live';
  }
  async isSessionActive(id: string) { const r = this.rows.get(id); return !!r && !r.revoked; }
  async rotateSession(id: string, presented: string, next: string) {
    const r = this.rows.get(id);
    if (!r || r.revoked || r.hash !== sha(presented)) return RotationOutcome.INVALID;
    r.hash = sha(next);
    return RotationOutcome.ROTATED;
  }
  async revokeSession(id: string) { const r = this.rows.get(id); if (r) r.revoked = true; }
  revokeAllUserSessions = jest.fn(async (userId: number, reason?: string) => {
    let n = 0;
    for (const r of this.rows.values()) if (r.userId === userId && !r.revoked) { r.revoked = true; r.reason = reason; n++; }
    return n;
  });
  live(userId: number) { return [...this.rows.values()].filter((r) => r.userId === userId && !r.revoked).length; }
}

// ─── helpers ────────────────────────────────────────────────────
type Res = { headers: Record<string, unknown>; body: any; status: number };
const setCookies = (res: Res): string[] => (res.headers['set-cookie'] as string[] | undefined) ?? [];
const cookieValue = (res: Res, name: string) =>
  setCookies(res).find((c) => c.startsWith(`${name}=`))?.split(';')[0].split('=').slice(1).join('=');
const ANDROID = { 'X-Client-Platform': 'android', 'X-App-Version': '0.1.0', 'User-Agent': 'okhttp/4.12.0' };

describe('AUTH-3 — account lifecycle (e2e)', () => {
  let app: INestApplication;
  let users: FakeUserRepo;
  let sessions: FakeSessions;
  let blacklisted: Set<string>;
  let activeOrders: Set<number>;
  let audit: { log: jest.Mock };
  let email: { sendWelcomeEmail: jest.Mock; sendPasswordResetEmail: jest.Mock };
  let hashing: { hashpassword: jest.Mock; comparePassword: jest.Mock };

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

    users = new FakeUserRepo(fixtures());
    sessions = new FakeSessions();
    blacklisted = new Set();
    activeOrders = new Set([4]);
    audit = { log: jest.fn() };
    email = { sendWelcomeEmail: jest.fn(), sendPasswordResetEmail: jest.fn() };
    hashing = {
      hashpassword: jest.fn(async (p: string) => `h:${p}`),
      comparePassword: jest.fn(async (p: string, h: string) => h === `h:${p}`),
    };
    const orders = {
      count: jest.fn(async (o: { where: { user: { id: number } } }) => (activeOrders.has(o.where.user.id) ? 1 : 0)),
    };
    const blacklist = {
      isBlacklisted: jest.fn(async (j: string) => blacklisted.has(j)),
      blacklistToken: jest.fn(async (j: string) => { blacklisted.add(j); }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController, AccountDeletionController],
      providers: [
        AuthenticationService,
        UsersService,
        { provide: getRepositoryToken(User), useValue: users },
        { provide: getRepositoryToken(Order), useValue: orders },
        { provide: AuditService, useValue: audit },
        { provide: UserAddressesService, useValue: {} },
        { provide: HashingProvider, useValue: hashing },
        { provide: JwtService, useValue: new JwtService({}) },
        { provide: ConfigService, useValue: new ConfigService(CONFIG) },
        { provide: EmailService, useValue: email },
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
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const login = (phone: string, headers: Record<string, string> = ANDROID, password = PASSWORD) =>
    http().post('/api/v1/auth/login').set(headers).send({ phone, password });
  const del = (access: string, body: object, headers: Record<string, string> = ANDROID) =>
    http().delete('/api/v1/users/me').set(headers).set('Authorization', `Bearer ${access}`).send(body);
  const row = (id: number) => users.rows.find((r) => r.id === id)!;

  // ═══════════════════════════════════════════════════════════════
  describe('DELETE /users/me', () => {
    it('mobile: deletes, ends every session, and the old tokens and phone stop working', async () => {
      const first = (await login('01710000001').expect(200)).body.data;
      const second = (await login('01710000001').expect(200)).body.data; // another device

      const res = await del(first.access_token, { password: PASSWORD }).expect(200);
      expect(res.body).toMatchObject({ success: true, data: { message: 'Account deleted' } });
      expect(setCookies(res)).toEqual([]); // mobile: no cookies, ever

      // Personal data gone, placeholder phone, inactive, soft-deleted.
      expect(row(1)).toMatchObject({
        full_name: 'Deleted User', email: null, phone: deletedAccountPhone(1), address: null,
        status: AccountStatus.INACTIVE, deleted_at: expect.any(Date),
      });
      expect(row(1).password).not.toBe(`h:${PASSWORD}`);
      expect(sessions.live(1)).toBe(0);
      expect(sessions.revokeAllUserSessions).toHaveBeenCalledWith(1, SessionRevocationReason.USER_LOGOUT_ALL);
      expect(users.queries.join('\n')).toMatch(/DELETE FROM "carts"/);

      // Old access tokens (this device and the other one) and the refresh token are dead.
      for (const t of [first.access_token, second.access_token]) {
        const me = await http().get('/api/v1/auth/me').set(ANDROID).set('Authorization', `Bearer ${t}`).expect(401);
        expect(['SESSION_REVOKED', 'TOKEN_INVALID']).toContain(me.body.code);
      }
      const r = await http().post('/api/v1/auth/refresh').set(ANDROID).send({ refresh_token: second.refresh_token }).expect(401);
      expect(r.body.success).toBe(false);

      // The old phone + password no longer signs in.
      expect((await login('01710000001').expect(401)).body.code).toBe('INVALID_CREDENTIALS');

      // Audit: who and what, never the old values.
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ userId: 1, action: 'ACCOUNT_SELF_DELETED', entityId: 1 }));
      expect(JSON.stringify(audit.log.mock.calls)).not.toMatch(/01710000001|Phone Only|Dhaka/);
    });

    it('web: deletes from a cookie-transport session, clears mm_rt/mm_csrf, and the cookie can no longer refresh', async () => {
      const web = await login('01710000003', {}).expect(200);
      const access = web.body.data.access_token;
      const rt = cookieValue(web, 'mm_rt')!;
      const csrf = cookieValue(web, 'mm_csrf')!;
      expect(rt).toBeTruthy();

      const res = await del(access, { password: PASSWORD }, {}).expect(200);
      const cleared = setCookies(res);
      expect(cleared.some((c) => /^mm_rt=;/.test(c) && /Expires=Thu, 01 Jan 1970/.test(c))).toBe(true);
      expect(cleared.some((c) => /^mm_csrf=;/.test(c))).toBe(true);

      await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${access}`).expect(401);
      await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${rt}; mm_csrf=${csrf}`).set('X-CSRF-Token', csrf).expect(401);
      expect(row(3).email).toBeNull();
    });

    it('the phone number is free again: a new signup with it creates a new account', async () => {
      const a = (await login('01710000001').expect(200)).body.data.access_token;
      await del(a, { password: PASSWORD }).expect(200);

      const signup = await http().post('/api/v1/auth/signup').set(ANDROID)
        .send({ phone: '01710000001', password: 'Another-Horse-7', full_name: 'New Owner' }).expect(201);
      expect(signup.body.data.user).toMatchObject({ phone: '01710000001', role: Role.USER });
      expect(signup.body.data.user.id).not.toBe(1);
      expect(row(1).phone).toBe(deletedAccountPhone(1)); // the old row keeps its placeholder
    });

    it('wrong password → 400 INVALID_CREDENTIALS (not 401, no refresh); the account and session stay', async () => {
      const a = (await login('01710000001').expect(200)).body.data.access_token;
      const res = await del(a, { password: 'Wrong-Horse-1' }).expect(400);
      expect(res.body).toMatchObject({ success: false, code: 'INVALID_CREDENTIALS' });
      expect(row(1)).toMatchObject({ phone: '01710000001', status: AccountStatus.ACTIVE });
      await http().get('/api/v1/auth/me').set(ANDROID).set('Authorization', `Bearer ${a}`).expect(200);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('staff → 403 STAFF_ACCOUNT_NOT_DELETABLE (after the password); nothing changes', async () => {
      const a = (await login('01710000002', {}).expect(200)).body.data.access_token; // web login
      const res = await del(a, { password: PASSWORD }, {}).expect(403);
      expect(res.body.code).toBe('STAFF_ACCOUNT_NOT_DELETABLE');
      expect(row(2)).toMatchObject({ phone: '01710000002', status: AccountStatus.ACTIVE });
      expect(sessions.live(2)).toBe(1);
    });

    it('staff with a wrong password gets the password error, so the role is not revealed', async () => {
      const a = (await login('01710000002', {}).expect(200)).body.data.access_token;
      expect((await del(a, { password: 'Wrong-Horse-1' }, {}).expect(400)).body.code).toBe('INVALID_CREDENTIALS');
    });

    it('active orders (PENDING … OUT_FOR_DELIVERY) → 409 ACCOUNT_HAS_ACTIVE_ORDERS; no session is touched', async () => {
      const a = (await login('01710000004').expect(200)).body.data.access_token;
      const res = await del(a, { password: PASSWORD }).expect(409);
      expect(res.body.code).toBe('ACCOUNT_HAS_ACTIVE_ORDERS');
      expect(sessions.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(row(4).status).toBe(AccountStatus.ACTIVE);
    });

    it('password missing → 400 VALIDATION_FAILED; no token → 401 TOKEN_MISSING', async () => {
      const a = (await login('01710000001').expect(200)).body.data.access_token;
      expect((await del(a, {}).expect(400)).body.code).toBe('VALIDATION_FAILED');
      expect((await http().delete('/api/v1/users/me').set(ANDROID).send({ password: PASSWORD }).expect(401)).body.code).toBe('TOKEN_MISSING');
    });
  });

  // ═══════════════════════════════════════════════════════════════
  describe('POST /auth/forgot-password by phone', () => {
    const forgot = (body: object) => http().post('/api/v1/auth/forgot-password').set(ANDROID).send(body);

    it('phone-only account, unknown number and account with e-mail get the identical answer', async () => {
      const phoneOnly = await forgot({ phone: '01710000001' }).expect(200);
      const unknown = await forgot({ phone: '01799999999' }).expect(200);
      const withMail = await forgot({ phone: '01710000003' }).expect(200);

      expect(phoneOnly.body.data).toEqual({ message: FORGOT_PASSWORD_PHONE_MESSAGE });
      expect(unknown.body.data).toEqual(phoneOnly.body.data);
      expect(withMail.body.data).toEqual(phoneOnly.body.data);
      expect(phoneOnly.body.message).toBe(unknown.body.message);
      expect(FORGOT_PASSWORD_PHONE_MESSAGE).toMatch(/contact MinMart support/);
    });

    it('only the account with an e-mail gets a reset mail, sent to that e-mail', async () => {
      await forgot({ phone: '01710000001' }).expect(200);
      await forgot({ phone: '01799999999' }).expect(200);
      expect(email.sendPasswordResetEmail).not.toHaveBeenCalled();

      await forgot({ phone: '01710000003' }).expect(200);
      expect(email.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
      expect(email.sendPasswordResetEmail.mock.calls[0][0]).toBe('mail@example.test');
    });

    it('no account found still costs one hash (no timing difference to a real reset)', async () => {
      hashing.hashpassword.mockClear();
      await forgot({ phone: '01799999999' }).expect(200);
      expect(hashing.hashpassword).toHaveBeenCalledTimes(1);
    });

    it('a deleted account is treated like an unknown number', async () => {
      const a = (await login('01710000003').expect(200)).body.data.access_token;
      await del(a, { password: PASSWORD }).expect(200);
      const res = await forgot({ phone: '01710000003' }).expect(200);
      expect(res.body.data).toEqual({ message: FORGOT_PASSWORD_PHONE_MESSAGE });
      expect(email.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('the e-mail path is unchanged (same message, mail only for a known e-mail)', async () => {
      const known = await forgot({ email: 'mail@example.test' }).expect(200);
      const unknown = await forgot({ email: 'nobody@example.test' }).expect(200);
      expect(known.body.data).toEqual({ message: 'If the email exists, a reset link has been sent' });
      expect(unknown.body.data).toEqual(known.body.data);
      expect(email.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    });

    it('validation: neither field → "Email is required"; a malformed phone → 400', async () => {
      const none = await forgot({}).expect(400);
      expect(JSON.stringify(none.body)).toMatch(/Email is required/);
      await forgot({ phone: '12345' }).expect(400);
      await forgot({ phone: '' }).expect(400);
    });
  });
});
