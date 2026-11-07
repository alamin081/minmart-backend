/**
 * ============================================================
 * AUTH-2 — real client IP (T-CONN A2) and CGNAT-safe rate limits (S7, R4)
 * ============================================================
 *
 * Real HTTP (supertest connects from loopback, which plays the trusted
 * hop: the Docker gateway for the direct path, the Next.js container for
 * the web path), the production trust-proxy parsing, the production
 * forwarded-header middleware, the production throttler config and the
 * real AuthenticationController with a mocked service.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { CanActivate, Controller, ExecutionContext, Get, INestApplication, Injectable, Req, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Request } from 'express';
import * as request from 'supertest';
import {
  ClientIpSource,
  forwardedHeadersMiddleware,
  parseTrustedProxies,
  resolveClientIp,
  TrustFn,
} from '../src/common/http/client-ip';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { getThrottlerConfig } from '../src/config/throttler.config';
import { RATE_LIMITS } from '../src/config/rate-limits';

@Controller()
class ProbeController {
  @Get('ip')
  ip(@Req() req: Request) {
    return { ip: resolveClientIp(req), cf: req.headers['cf-connecting-ip'] ?? null, xff: req.headers['x-forwarded-for'] ?? null };
  }

  @Get('ping')
  ping() {
    return { ok: true };
  }
}

/** Stands in for JwtAuthGuard (which runs before ThrottlerGuard): x-test-user → req.user.sub. */
@Injectable()
class TestUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: { sub: number } }>();
    const id = req.headers['x-test-user'];
    if (typeof id === 'string') req.user = { sub: Number(id) };
    return true;
  }
}

const authService = {
  login: jest.fn(async () => ({ user: { id: 1 }, access_token: 'a', refresh_token: 'r' })),
  signup: jest.fn(async () => ({ user: { id: 1 }, access_token: 'a', refresh_token: 'r' })),
  forgotPassword: jest.fn(async () => ({ message: 'ok' })),
  resetPassword: jest.fn(async () => ({ message: 'ok' })),
  refreshTokens: jest.fn(), logout: jest.fn(), logoutAll: jest.fn(), me: jest.fn(), changePassword: jest.fn(),
};

async function appWith(opts: { trusted?: string; source?: ClientIpSource } = {}) {
  const env: Record<string, unknown> = { JWT_SECRET: 'auth2-test-secret' };
  const config = new ConfigService(env);
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRootAsync({ useFactory: () => getThrottlerConfig(config, null) })],
    controllers: [ProbeController, AuthenticationController],
    providers: [
      { provide: ConfigService, useValue: config },
      { provide: AuthenticationService, useValue: authService },
      { provide: APP_GUARD, useClass: TestUserGuard },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
    ],
  })
    .overrideGuard(RefreshSessionThrottleGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  // exactly what main.ts does
  app.set('trust proxy', parseTrustedProxies(opts.trusted ?? 'loopback,uniquelocal'));
  const trustFn = app.getHttpAdapter().getInstance().get('trust proxy fn') as TrustFn;
  app.use(forwardedHeadersMiddleware(trustFn, opts.source ?? 'cf-connecting-ip'));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new GlobalExceptionFilter());
  await app.init();
  return app;
}

const LOOPBACK = /^(::ffff:)?127\.0\.0\.1$|^::1$/;
const probe = async (app: INestApplication, headers: Record<string, string>) => (await request(app.getHttpServer()).get('/ip').set(headers)).body;

/** Pins env limits for one describe block. */
function pinEnv(values: Record<string, string>) {
  beforeAll(() => Object.assign(process.env, values));
  afterAll(() => {
    for (const key of Object.keys(values)) delete process.env[key];
  });
}

beforeEach(() => jest.clearAllMocks());

// ═══════════════════════════════════════════════════════════════
describe('T-CONN A2: the client IP on the three paths (CLIENT_IP_SOURCE=cf-connecting-ip, default)', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await appWith()));
  afterAll(() => app.close());

  it('path 2, direct (emulator / local tool → gateway → backend): a client-typed X-Forwarded-For is ignored', async () => {
    const r = await probe(app, { 'X-Forwarded-For': '1.2.3.4' });
    expect(r.ip).toMatch(LOOPBACK);
    expect(r.xff).toBeNull();
    // the measured 2026-11-07 attack: B6 alone answered 1.2.3.4 here
    expect((await probe(app, { 'X-Forwarded-For': '1.2.3.4, 5.6.7.8' })).ip).toMatch(LOOPBACK);
  });

  it('path 1, tunnel (phone → Cloudflare → cloudflared → gateway): CF-Connecting-IP is the client, whatever X-Forwarded-For says', async () => {
    const r = await probe(app, { 'CF-Connecting-IP': '119.15.154.137', 'X-Forwarded-For': '6.6.6.6, 119.15.154.137' });
    expect(r.ip).toBe('119.15.154.137');
    expect(r.xff).toBe('119.15.154.137');
    // a client-typed prefix cannot win either
    expect((await probe(app, { 'CF-Connecting-IP': '119.15.154.137', 'X-Forwarded-For': '1.2.3.4' })).ip).toBe('119.15.154.137');
  });

  it('path 3, web (browser → Cloudflare → Next.js → backend): unchanged, the CF address the frontend middleware forwarded', async () => {
    // frontend middleware.ts: X-Forwarded-For := CF-Connecting-IP, headers otherwise passed on
    expect((await probe(app, { 'CF-Connecting-IP': '103.4.145.2', 'X-Forwarded-For': '103.4.145.2' })).ip).toBe('103.4.145.2');
    // web without Cloudflare (local :4000): the middleware removed X-Forwarded-For → the proxy hop, as before
    expect((await probe(app, {})).ip).toMatch(LOOPBACK);
  });

  it('a malformed CF-Connecting-IP is dropped, never half-used', async () => {
    for (const bad of ['1.2.3.4, 5.6.7.8', 'not-an-ip', '999.1.1.1', ' ']) {
      const r = await probe(app, { 'CF-Connecting-IP': bad, 'X-Forwarded-For': '1.2.3.4' });
      expect(r.ip).toMatch(LOOPBACK);
      expect(r.cf).toBeNull();
    }
  });

  it('IPv6 client address from Cloudflare', async () => {
    expect((await probe(app, { 'CF-Connecting-IP': '2001:DB8::7' })).ip).toBe('2001:db8::7');
  });

  it('IPv4-mapped IPv6 is reported as plain IPv4 (one bucket per client, whatever the spelling)', async () => {
    expect((await probe(app, { 'CF-Connecting-IP': '::ffff:203.0.113.9' })).ip).toBe('203.0.113.9');
  });
});

describe('T-CONN A2: CF-Connecting-IP only from a trusted proxy', () => {
  let app: INestApplication;
  // loopback is not trusted here → the peer itself is the client
  beforeAll(async () => (app = await appWith({ trusted: '10.0.0.0/8' })));
  afterAll(() => app.close());

  it('an untrusted peer cannot name its own IP with either header, and the header is removed', async () => {
    const r = await probe(app, { 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-For': '1.2.3.4' });
    expect(r.ip).toMatch(LOOPBACK);
    expect(r.cf).toBeNull();
  });
});

describe('CLIENT_IP_SOURCE=x-forwarded-for keeps the B6 behaviour (non-Cloudflare proxy)', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await appWith({ source: 'x-forwarded-for' })));
  afterAll(() => app.close());

  it('right-most untrusted X-Forwarded-For entry', async () => {
    expect((await probe(app, { 'X-Forwarded-For': '203.0.113.55, 119.15.154.137' })).ip).toBe('119.15.154.137');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('S7: login behind one carrier NAT address', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await appWith()));
  afterAll(() => app.close());

  it('defaults: login 300/min per IP (was 10)', () => {
    expect(RATE_LIMITS.loginIp).toMatchObject({ default: 300, ttlMs: 60_000 });
  });

  it('60 customers with different phones log in from ONE IP within a minute: none is blocked', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 60; i++) {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .set('CF-Connecting-IP', '103.230.104.10')
        .send({ phone: `0171000${String(1000 + i)}`, password: 'Correct-Pass-1' });
      codes.push(res.status);
    }
    expect(codes.every((c) => c === 200)).toBe(true);
    expect(authService.login).toHaveBeenCalledTimes(60);
  });
});

describe('S7: the per-IP login ceiling still exists (pinned to 20) and answers RATE_LIMITED + Retry-After', () => {
  pinEnv({ RATE_LOGIN_IP_LIMIT: '20' });
  let app: INestApplication;
  beforeAll(async () => (app = await appWith()));
  afterAll(() => app.close());

  it('the 21st attempt from one IP is 429; another IP is unaffected', async () => {
    const send = (ip: string, i: number) =>
      request(app.getHttpServer()).post('/auth/login').set('CF-Connecting-IP', ip).send({ phone: `0181000${1000 + i}`, password: 'x-Pass-123' });
    for (let i = 0; i < 20; i++) expect((await send('198.51.100.7', i)).status).toBe(200);
    const blocked = await send('198.51.100.7', 99);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await send('198.51.100.8', 1)).status).toBe(200);
  });

  it('a fake X-Forwarded-For does not open a new bucket (the A2 fix also protects the limit)', async () => {
    const r = await request(app.getHttpServer())
      .post('/auth/login')
      .set('CF-Connecting-IP', '198.51.100.7')
      .set('X-Forwarded-For', '9.9.9.9')
      .send({ phone: '01810009999', password: 'x-Pass-123' });
    expect(r.status).toBe(429);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('S7: signed-in users sharing one IP are counted per user (THROTTLE_IP_LIMIT=5, THROTTLE_USER_LIMIT=5 pinned)', () => {
  pinEnv({ THROTTLE_IP_LIMIT: '5', THROTTLE_USER_LIMIT: '5' });
  let app: INestApplication;
  beforeAll(async () => (app = await appWith()));
  afterAll(() => app.close());

  const ping = (user?: number) => {
    const r = request(app.getHttpServer()).get('/ping').set('CF-Connecting-IP', '103.230.104.20');
    return (user ? r.set('x-test-user', String(user)) : r).then((res) => res);
  };

  it('defaults: 300 per user, 600 per anonymous IP (was 100 per IP)', () => {
    expect(RATE_LIMITS.user.default).toBe(300);
    expect(RATE_LIMITS.ip.default).toBe(600);
  });

  it('the anonymous bucket of the shared IP runs out; signed-in users on that IP are not affected', async () => {
    for (let i = 0; i < 5; i++) expect((await ping()).status).toBe(200);
    const anon = await ping();
    expect(anon.status).toBe(429);
    expect(anon.body.code).toBe('RATE_LIMITED');
    expect(anon.headers['retry-after']).toBeDefined();
    expect((await ping(101)).status).toBe(200);
    expect((await ping(102)).status).toBe(200);
  });

  it('one user using up their own allowance does not block another user on the same IP', async () => {
    for (let i = 0; i < 5; i++) expect((await ping(201)).status).toBe(200);
    expect((await ping(201)).status).toBe(429);
    expect((await ping(202)).status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('per-account limits (RATE_SIGNUP_PHONE_LIMIT=3, RATE_FORGOT_EMAIL_LIMIT=2, RATE_FORGOT_PHONE_LIMIT=2 pinned)', () => {
  pinEnv({ RATE_SIGNUP_PHONE_LIMIT: '3', RATE_FORGOT_EMAIL_LIMIT: '2', RATE_FORGOT_PHONE_LIMIT: '2' });
  let app: INestApplication;
  beforeAll(async () => (app = await appWith()));
  afterAll(() => app.close());

  const signup = (phone: string, ip: string) =>
    request(app.getHttpServer()).post('/auth/signup').set('CF-Connecting-IP', ip).send({ phone, password: 'Str0ng!Passw0rd' });

  it('signup counts per phone across spellings and IPs; another phone from the same IP is fine', async () => {
    expect((await signup('01712345670', '203.0.113.1')).status).toBe(201);
    expect((await signup('+8801712345670', '203.0.113.2')).status).not.toBe(429);
    expect((await signup('8801712345670', '203.0.113.3')).status).not.toBe(429);
    const blocked = await signup('01712345670', '203.0.113.4');
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(JSON.stringify(blocked.body)).not.toContain('01712345670');
    expect((await signup('01712345671', '203.0.113.4')).status).toBe(201);
  });

  it('forgot-password counts per e-mail (case-insensitive)', async () => {
    const forgot = (email: string) => request(app.getHttpServer()).post('/auth/forgot-password').set('CF-Connecting-IP', '203.0.113.50').send({ email });
    expect((await forgot('karim@example.com')).status).toBe(200);
    expect((await forgot('KARIM@example.com')).status).toBe(200);
    expect((await forgot('karim@example.com')).status).toBe(429);
    expect((await forgot('rahim@example.com')).status).toBe(200);
  });

  it('AUTH-3: forgot-password by phone counts per phone (any spelling), apart from the e-mail counter', async () => {
    const forgot = (body: object) => request(app.getHttpServer()).post('/auth/forgot-password').set('CF-Connecting-IP', '203.0.113.51').send(body);
    expect((await forgot({ phone: '01712345680' })).status).toBe(200);
    expect((await forgot({ phone: '+8801712345680' })).status).toBe(200);
    const blocked = await forgot({ phone: '8801712345680' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(JSON.stringify(blocked.body)).not.toContain('1712345680');
    expect((await forgot({ phone: '01712345681' })).status).toBe(200);
    expect((await forgot({ email: 'phone-test@example.com' })).status).toBe(200);
  });

  it('defaults', () => {
    expect(RATE_LIMITS.signupIp).toMatchObject({ default: 50, ttlMs: 15 * 60_000 });
    expect(RATE_LIMITS.signupPhone).toMatchObject({ default: 5, ttlMs: 60 * 60_000 });
    expect(RATE_LIMITS.refreshIp).toMatchObject({ default: 300, ttlMs: 60_000 });
    expect(RATE_LIMITS.resetIp).toMatchObject({ default: 30, ttlMs: 15 * 60_000 });
    expect(RATE_LIMITS.forgotEmail).toMatchObject({ default: 3, ttlMs: 60 * 60_000 });
    expect(RATE_LIMITS.resetEmail).toMatchObject({ default: 5, ttlMs: 15 * 60_000 });
    expect(RATE_LIMITS.forgotPhone).toMatchObject({ default: 3, ttlMs: 60 * 60_000 });
    expect(RATE_LIMITS.deleteAccount).toMatchObject({ default: 5, ttlMs: 60 * 60_000 });
  });
});
