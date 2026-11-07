/**
 * ============================================================
 * B3 — cookie transport, CSRF, CORS (07-SECURITY-TEST-PLAN §5, §6)
 * ============================================================
 *
 * Real AuthenticationController, real CsrfGuard (global, as in
 * app.module), real PaymentsController, real cookie-parser and the
 * production ValidationPipe, under the /api/v1 prefix. The auth and
 * payment services are doubles: what is under test is the transport
 * layer — which token is taken from where, which cookies are set or
 * cleared, and what is refused.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  Injectable,
  Post,
  Req,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Request } from 'express';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { CookieCredential, CsrfGuard, isCsrfExempt } from '../src/common/guards/csrf.guard';
import { corsOptions } from '../src/config/cors.config';

// ─── tokens ─────────────────────────────────────────────────────
const NOW = () => Math.floor(Date.now() / 1000);
const WEEK = 7 * 24 * 3600;
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** A JWT-shaped string whose `exp` the cookie code can read. */
const jwt = (name: string, ttl = WEEK) => `${b64({ alg: 'HS256' })}.${b64({ n: name, exp: NOW() + ttl })}.sig`;

const T1 = jwt('T1');
const T2 = jwt('T2');
const T3 = jwt('T3');
const NEXT: Record<string, string> = { [T1]: T2, [T2]: T3 };

// ─── env ────────────────────────────────────────────────────────
const KEYS = ['AUTH_COOKIE_TRANSPORT', 'COOKIE_SECURE', 'LEGACY_COOKIE_CUTOVER_AT', 'NODE_ENV'] as const;
const saved: Record<string, string | undefined> = {};
function env(over: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) delete process.env[k];
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, over);
}
const ON = { AUTH_COOKIE_TRANSPORT: 'true' };

// ─── Set-Cookie helpers ─────────────────────────────────────────
type Res = { headers: Record<string, unknown> };
const setCookies = (res: Res): string[] => (res.headers['set-cookie'] as string[] | undefined) ?? [];
const cookie = (res: Res, name: string) => setCookies(res).find((c) => c.startsWith(`${name}=`));
const valueOf = (c: string | undefined) => c?.split(';')[0].split('=').slice(1).join('=');
const attrs = (c: string | undefined) => (c ?? '').split(';').slice(1).map((s) => s.trim().toLowerCase());
const isCleared = (c: string | undefined) => !!c && valueOf(c) === '' && /expires=thu, 01 jan 1970/i.test(c);

// ─── test-only pieces ───────────────────────────────────────────
/** Stands in for JwtAuthGuard: a Bearer request is user 1. */
@Injectable()
class FakeAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();
    if (req.headers.authorization) req.user = { sub: 1, jti: 'j', sid: 's', exp: NOW() + 600 };
    return true;
  }
}

/** Echoes which cookies reached a non-auth path, and a marked near-miss of a payment path. */
@Controller()
class ProbeController {
  @Get('probe')
  probe(@Req() req: Request) {
    return { cookies: Object.keys(req.cookies ?? {}) };
  }

  @CookieCredential()
  @Post('payments/successX')
  nearMiss() {
    return { ok: true };
  }
}

describe('B3 — cookie transport (e2e)', () => {
  let app: INestApplication;
  let auth: {
    login: jest.Mock;
    signup: jest.Mock;
    refreshTokens: jest.Mock;
    refreshTokenPlatform: jest.Mock;
    logout: jest.Mock;
    forgotPassword: jest.Mock;
    resetPassword: jest.Mock;
  };
  const graceFor = new Set<string>();
  const revoked = new Set<string>();

  beforeAll(() => {
    for (const k of KEYS) saved[k] = process.env[k];
  });
  afterAll(() => {
    for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  });

  beforeEach(async () => {
    graceFor.clear();
    revoked.clear();
    auth = {
      login: jest.fn().mockResolvedValue({ user: { id: 1 }, access_token: 'a1', refresh_token: T1 }),
      signup: jest.fn().mockResolvedValue({ user: { id: 1 }, access_token: 'a1', refresh_token: T1 }),
      refreshTokens: jest.fn(async ({ refresh_token }: { refresh_token: string }) => {
        if (revoked.has(refresh_token) || !NEXT[refresh_token]) throw new UnauthorizedException('Invalid or expired refresh token');
        if (graceFor.has(refresh_token)) return { message: 'Token already rotated', rotated: false };
        return { message: 'Tokens refreshed successfully', rotated: true, access_token: 'a2', refresh_token: NEXT[refresh_token] };
      }),
      logout: jest.fn().mockResolvedValue({ message: 'Logged out successfully' }),
      // AUTH-1: these tokens name web sessions (or none)
      refreshTokenPlatform: jest.fn().mockResolvedValue(null),
      forgotPassword: jest.fn(),
      resetPassword: jest.fn(),
    };
    const payments = {
      handleSuccess: jest.fn().mockResolvedValue({ ok: 'success' }),
      handleFailure: jest.fn().mockResolvedValue({ ok: 'fail' }),
      handleCancel: jest.fn().mockResolvedValue({ ok: 'cancel' }),
      handleIpn: jest.fn().mockResolvedValue({ ok: 'ipn' }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController, PaymentsController, ProbeController],
      providers: [
        { provide: AuthenticationService, useValue: auth },
        { provide: PaymentsService, useValue: payments },
        { provide: APP_GUARD, useClass: FakeAuthGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
      ],
    })
      // B6: per-session refresh throttle has its own tests (refresh-session-throttle.guard.spec.ts)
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
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const LOGIN = { phone: '01700000001', password: 'Password1!' };
  const SIGNUP = { phone: '01700000001', password: 'Password1!', full_name: 'K' };

  // ═════════════════════════════════════════════════════════════
  describe('flag OFF (default) — behaviour exactly as before B3', () => {
    beforeEach(() => env({}));

    it('login sets no cookie and returns refresh_token in the body', async () => {
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(setCookies(res)).toEqual([]);
      expect(res.body.refresh_token).toBe(T1);
    });

    it('refresh from the body works and sets no cookie', async () => {
      const res = await http().post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(200);
      expect(res.body).toMatchObject({ rotated: true, refresh_token: T2 });
      expect(setCookies(res)).toEqual([]);
    });

    it('refresh without a body token is still the 400 validation error', async () => {
      const res = await http().post('/api/v1/auth/refresh').send({}).expect(400);
      expect(JSON.stringify(res.body)).toContain('Refresh token is required');
    });

    it('a mm_rt cookie is ignored entirely (no CSRF check, no cookie transport)', async () => {
      await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T1}`).send({}).expect(400);
      expect(auth.refreshTokens).not.toHaveBeenCalled();
    });

    it('cookie + different body token is NOT 400 ambiguous — the body is used as before', async () => {
      const res = await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T2}`).send({ refresh_token: T1 }).expect(200);
      expect(auth.refreshTokens).toHaveBeenCalledWith({ refresh_token: T1 });
      expect(setCookies(res)).toEqual([]);
    });

    it('logout clears nothing', async () => {
      const res = await http().post('/api/v1/auth/logout').set('Authorization', 'Bearer a').expect(200);
      expect(setCookies(res)).toEqual([]);
    });

    it('AUTH_COOKIE_TRANSPORT=false behaves the same as unset', async () => {
      env({ AUTH_COOKIE_TRANSPORT: 'false' });
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(setCookies(res)).toEqual([]);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('flag ON — cookies issued on login / signup (§5.7, §5.8)', () => {
    it('mm_rt: HttpOnly, Secure, SameSite=Lax, Path=/api/v1/auth, host-only, Max-Age = token lifetime', async () => {
      env(ON);
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      const rt = cookie(res, 'mm_rt');
      expect(valueOf(rt)).toBe(T1);
      expect(attrs(rt)).toEqual(expect.arrayContaining(['httponly', 'secure', 'samesite=lax', 'path=/api/v1/auth']));
      expect(attrs(rt).some((a) => a.startsWith('domain='))).toBe(false);
      const maxAge = Number(attrs(rt).find((a) => a.startsWith('max-age='))?.split('=')[1]);
      expect(maxAge).toBeGreaterThan(WEEK - 10);
      expect(maxAge).toBeLessThanOrEqual(WEEK);
    });

    it('mm_csrf: readable by JS (no HttpOnly), Secure, SameSite=Lax, Path=/, random', async () => {
      env(ON);
      const a = cookie(await http().post('/api/v1/auth/login').send(LOGIN), 'mm_csrf');
      const b = cookie(await http().post('/api/v1/auth/login').send(LOGIN), 'mm_csrf');
      expect(attrs(a)).toEqual(expect.arrayContaining(['secure', 'samesite=lax', 'path=/']));
      expect(attrs(a)).not.toContain('httponly');
      expect(valueOf(a)).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(valueOf(a)).not.toBe(valueOf(b));
    });

    it('signup sets the same cookies', async () => {
      env(ON);
      const res = await http().post('/api/v1/auth/signup').send(SIGNUP).expect(201);
      expect(valueOf(cookie(res, 'mm_rt'))).toBe(T1);
      expect(cookie(res, 'mm_csrf')).toBeDefined();
    });

    it('before the cutover the body still carries refresh_token (current web client keeps working)', async () => {
      env(ON);
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(res.body.refresh_token).toBe(T1);
    });

    it('§5.8 development: COOKIE_SECURE=false drops Secure, everything else identical', async () => {
      env({ ...ON, NODE_ENV: 'development', COOKIE_SECURE: 'false' });
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(attrs(cookie(res, 'mm_rt'))).not.toContain('secure');
      expect(attrs(cookie(res, 'mm_rt'))).toEqual(expect.arrayContaining(['httponly', 'samesite=lax', 'path=/api/v1/auth']));
      expect(attrs(cookie(res, 'mm_csrf'))).not.toContain('secure');
    });

    it('§5.7 production: Secure is ON even if COOKIE_SECURE=false is set', async () => {
      env({ ...ON, NODE_ENV: 'production', COOKIE_SECURE: 'false' });
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(attrs(cookie(res, 'mm_rt'))).toContain('secure');
      expect(attrs(cookie(res, 'mm_csrf'))).toContain('secure');
    });

    it('§5.6 the browser sends mm_rt only to /api/v1/auth — not to other API paths', async () => {
      env({ ...ON, COOKIE_SECURE: 'false' }); // the test agent speaks plain HTTP
      const agent = request.agent(app.getHttpServer());
      await agent.post('/api/v1/auth/login').send(LOGIN).expect(200);
      const probe = await agent.get('/api/v1/probe').expect(200);
      expect(probe.body.cookies).toEqual(['mm_csrf']);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('flag ON — refresh by cookie and CSRF (§6.1–6.4)', () => {
    beforeEach(() => env(ON));
    const withCookies = (rt: string, csrf = 'C'.repeat(43)) => `mm_rt=${rt}; mm_csrf=${csrf}`;

    it('§6.1 cookie only, no X-CSRF-Token → 403', async () => {
      const res = await http().post('/api/v1/auth/refresh').set('Cookie', withCookies(T1)).send({}).expect(403);
      expect(JSON.stringify(res.body)).toContain('CSRF_TOKEN_INVALID');
      expect(auth.refreshTokens).not.toHaveBeenCalled();
    });

    it('§6.2 mismatched X-CSRF-Token → 403', async () => {
      await http().post('/api/v1/auth/refresh').set('Cookie', withCookies(T1)).set('X-CSRF-Token', 'D'.repeat(43)).send({}).expect(403);
      expect(auth.refreshTokens).not.toHaveBeenCalled();
    });

    it('a CSRF failure does not clear the cookies', async () => {
      const res = await http().post('/api/v1/auth/refresh').set('Cookie', withCookies(T1)).send({}).expect(403);
      expect(setCookies(res)).toEqual([]);
    });

    it('§6.3 matching X-CSRF-Token → 200, rotated, new cookies, NO refresh_token in the body', async () => {
      const res = await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', withCookies(T1))
        .set('X-CSRF-Token', 'C'.repeat(43))
        .send({})
        .expect(200);
      expect(auth.refreshTokens).toHaveBeenCalledWith({ refresh_token: T1 });
      expect(res.body).toMatchObject({ rotated: true, access_token: 'a2' });
      expect(res.body).not.toHaveProperty('refresh_token');
      expect(valueOf(cookie(res, 'mm_rt'))).toBe(T2);
      expect(valueOf(cookie(res, 'mm_csrf'))).not.toBe('C'.repeat(43));
    });

    it('§6.4 Bearer-only POST with no cookie needs no CSRF (logout → 200)', async () => {
      await http().post('/api/v1/auth/logout').set('Authorization', 'Bearer a').expect(200);
    });

    it('logout carrying mm_rt (Path=/api/v1/auth) needs no CSRF — it is Bearer-authenticated', async () => {
      await http().post('/api/v1/auth/logout').set('Authorization', 'Bearer a').set('Cookie', withCookies(T1)).expect(200);
    });

    it('login carrying a stale mm_rt needs no CSRF — the cookie is not its credential', async () => {
      await http().post('/api/v1/auth/login').set('Cookie', withCookies(T1)).send(LOGIN).expect(200);
    });

    it('§5.5 X-Client-Platform: android with a cookie is still treated as web: CSRF required', async () => {
      await http().post('/api/v1/auth/refresh').set('X-Client-Platform', 'android').set('Cookie', withCookies(T1)).send({}).expect(403);
    });

    it('CSRF header present but mm_csrf cookie missing → 403', async () => {
      await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T1}`).set('X-CSRF-Token', 'C'.repeat(43)).send({}).expect(403);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('flag ON — transport selection (§5.3, §5.4)', () => {
    beforeEach(() => env(ON));

    it('body only → 200; cookies are set too, and the body still carries refresh_token', async () => {
      const res = await http().post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(200);
      expect(res.body.refresh_token).toBe(T2);
      expect(valueOf(cookie(res, 'mm_rt'))).toBe(T2);
    });

    it('cookie + the SAME body token → body path, no CSRF needed (the current web client)', async () => {
      const res = await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T1}`).send({ refresh_token: T1 }).expect(200);
      expect(res.body.refresh_token).toBe(T2);
    });

    it('§5.3 cookie + a DIFFERENT body token → 400 AMBIGUOUS_TOKEN_TRANSPORT, nothing rotated, cookies kept', async () => {
      const res = await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T2}`).send({ refresh_token: T1 }).expect(400);
      expect(JSON.stringify(res.body)).toContain('AMBIGUOUS_TOKEN_TRANSPORT');
      expect(auth.refreshTokens).not.toHaveBeenCalled();
      expect(setCookies(res)).toEqual([]);
    });

    it('§5.4 neither cookie nor body → 401 NO_REFRESH_TOKEN', async () => {
      const res = await http().post('/api/v1/auth/refresh').send({}).expect(401);
      expect(JSON.stringify(res.body)).toContain('NO_REFRESH_TOKEN');
    });

    it('an empty-string body token is still a validation error', async () => {
      await http().post('/api/v1/auth/refresh').send({ refresh_token: '' }).expect(400);
    });

    it('grace window (rotated:false) → 200 and NO cookie is set', async () => {
      graceFor.add(T1);
      const res = await http().post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(200);
      expect(res.body).toMatchObject({ rotated: false });
      expect(setCookies(res)).toEqual([]);
    });

    it('a refused refresh (revoked / reused session) clears both cookies', async () => {
      revoked.add(T1);
      const res = await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', `mm_rt=${T1}; mm_csrf=x`)
        .set('X-CSRF-Token', 'x')
        .send({})
        .expect(401);
      expect(isCleared(cookie(res, 'mm_rt'))).toBe(true);
      expect(isCleared(cookie(res, 'mm_csrf'))).toBe(true);
      expect(attrs(cookie(res, 'mm_rt'))).toContain('path=/api/v1/auth');
    });

    /**
     * Two tabs, current (pre-B6) web client. Tab A refreshes first and the
     * browser stores the new cookie (T2). Tab B was already holding T1 in
     * memory and sends it in the body — the browser attaches the NEW cookie.
     */
    it('two tabs: after tab A refreshes, tab B sending the old body token gets 400, and its retry with the stored token succeeds', async () => {
      const agent = request.agent(app.getHttpServer());
      env({ ...ON, COOKIE_SECURE: 'false' });
      await agent.post('/api/v1/auth/login').send(LOGIN).expect(200); // jar: mm_rt=T1

      const tabA = await agent.post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(200); // jar: mm_rt=T2
      expect(tabA.body.refresh_token).toBe(T2);

      const tabB = await agent.post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(400);
      expect(JSON.stringify(tabB.body)).toContain('AMBIGUOUS_TOKEN_TRANSPORT');
      expect(setCookies(tabB)).toEqual([]); // tab A's session is untouched
      expect(auth.refreshTokens).toHaveBeenCalledTimes(1); // the stale token never reached rotation

      // Tab B re-reads the shared store (now T2, written by tab A) and retries.
      const retry = await agent.post('/api/v1/auth/refresh').send({ refresh_token: T2 }).expect(200);
      expect(retry.body.refresh_token).toBe(T3);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('flag ON — after LEGACY_COOKIE_CUTOVER_AT (transitional window closed)', () => {
    beforeEach(() => env({ ...ON, LEGACY_COOKIE_CUTOVER_AT: '2020-01-01T00:00:00Z' }));

    it('§5.1 a body token is refused: 401 BODY_TRANSPORT_RETIRED', async () => {
      const res = await http().post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(401);
      expect(JSON.stringify(res.body)).toContain('BODY_TRANSPORT_RETIRED');
      expect(auth.refreshTokens).not.toHaveBeenCalled();
    });

    it('…even when the same token is also in the cookie', async () => {
      await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T1}`).send({ refresh_token: T1 }).expect(401);
    });

    it('login no longer returns refresh_token in the body; the cookie carries it', async () => {
      const res = await http().post('/api/v1/auth/login').send(LOGIN).expect(200);
      expect(res.body).not.toHaveProperty('refresh_token');
      expect(valueOf(cookie(res, 'mm_rt'))).toBe(T1);
    });

    it('cookie refresh with CSRF still works', async () => {
      await http().post('/api/v1/auth/refresh').set('Cookie', `mm_rt=${T1}; mm_csrf=k`).set('X-CSRF-Token', 'k').send({}).expect(200);
    });

    it('a future cutover keeps the body transport open', async () => {
      env({ ...ON, LEGACY_COOKIE_CUTOVER_AT: new Date(Date.now() + 86_400_000).toISOString() });
      await http().post('/api/v1/auth/refresh').send({ refresh_token: T1 }).expect(200);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('flag ON — logout', () => {
    beforeEach(() => env(ON));

    it('logout clears mm_rt (same Path) and mm_csrf', async () => {
      const res = await http().post('/api/v1/auth/logout').set('Authorization', 'Bearer a').expect(200);
      expect(isCleared(cookie(res, 'mm_rt'))).toBe(true);
      expect(attrs(cookie(res, 'mm_rt'))).toContain('path=/api/v1/auth');
      expect(isCleared(cookie(res, 'mm_csrf'))).toBe(true);
      expect(attrs(cookie(res, 'mm_csrf'))).toContain('path=/');
    });

    it('a failed logout (session not revoked) does NOT clear the cookies', async () => {
      auth.logout.mockRejectedValueOnce(new Error('db down'));
      const res = await http().post('/api/v1/auth/logout').set('Authorization', 'Bearer a');
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(setCookies(res)).toEqual([]);
    });
  });

  // ═════════════════════════════════════════════════════════════
  describe('payment callbacks stay CSRF-free (§6.5–6.7)', () => {
    beforeEach(() => env(ON));

    it.each(['success', 'fail', 'cancel', 'ipn'])('§6.5/6.6 POST /payments/%s with cookies and no CSRF token → 2xx', async (p) => {
      const res = await http().post(`/api/v1/payments/${p}`).set('Cookie', `mm_rt=${T1}; mm_csrf=k`).send({ tran_id: 't', val_id: 'v' });
      expect(res.status).toBeLessThan(300);
    });

    it('§6.7 the exemption list is exact', () => {
      expect(isCsrfExempt('/api/v1/payments/success')).toBe(true);
      expect(isCsrfExempt('/api/v1/payments/ipn?x=1')).toBe(true);
      for (const p of ['/api/v1/payments/successX', '/api/v1/payments/success/', '/api/v1/payments/Success', '/payments/success', '/api/v1/payments/initiate/1', '/api/v1/auth/refresh']) {
        expect(isCsrfExempt(p)).toBe(false);
      }
    });

    it('§6.7 a cookie-credential route at a near-miss path is NOT exempt → 403', async () => {
      await http().post('/api/v1/payments/successX').set('Cookie', `mm_rt=${T1}; mm_csrf=k`).send({}).expect(403);
    });
  });
});

// ═══════════════════════════════════════════════════════════════
describe('B3 — exact-origin CORS (§6.8, §6.9)', () => {
  let app: INestApplication;
  const ALLOWED = 'https://demo.example.com';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [ProbeController] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.enableCors(corsOptions(ALLOWED));
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('§6.8 an unlisted origin gets no Access-Control-Allow-Origin (preflight and simple request)', async () => {
    for (const origin of ['https://evil.example', 'https://demo.example.com.evil.example', 'http://demo.example.com', 'null']) {
      const pre = await request(app.getHttpServer()).options('/api/v1/probe').set('Origin', origin).set('Access-Control-Request-Method', 'POST');
      expect(pre.headers['access-control-allow-origin']).toBeUndefined();
      const get = await request(app.getHttpServer()).get('/api/v1/probe').set('Origin', origin);
      expect(get.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('§6.9 the configured origin is echoed exactly, with credentials', async () => {
    const pre = await request(app.getHttpServer()).options('/api/v1/probe').set('Origin', ALLOWED).set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(pre.headers['access-control-allow-credentials']).toBe('true');
    expect(pre.headers['access-control-allow-origin']).not.toBe('*');
  });
});
