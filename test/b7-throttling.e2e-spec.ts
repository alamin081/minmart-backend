/**
 * ============================================================
 * B7 — rate limits see the REAL client (07 §9.1, §9.6, §9.7, §11.4)
 * ============================================================
 *
 * Before B6 every request reached the backend from the frontend
 * container, so the IP-keyed throttles were effectively global. B6 set
 * `trust proxy` to TRUSTED_PROXIES; the ThrottlerGuard keys on req.ip.
 * These tests prove, over real HTTP with the real global ThrottlerGuard,
 * the production trust-proxy parsing and the production fail-open
 * storage, that:
 *
 *   1. two real client IPs get separate buckets;
 *   2. a spoofed X-Forwarded-For cannot open a new bucket — neither by
 *      varying the left-most entries behind a trusted proxy, nor at all
 *      from an untrusted peer;
 *   3. the keys handed to Redis are hashes — no raw IP;
 *   4. B6 behaviour is intact: the service receives the right-most
 *      untrusted address;
 *   5. with Redis unavailable the limits still apply (memory).
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule, ThrottlerStorage } from '@nestjs/throttler';
import * as request from 'supertest';
import { parseTrustedProxies } from '../src/common/http/client-ip';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { FailOpenThrottlerStorage } from '../src/redis/fail-open-throttler.storage';
import { LoginRateLimitedException } from '../src/authentication/login-attempts.service';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';

// AUTH-2: the login per-IP default is 300/min now (config/rate-limits.ts);
// these tests are about which bucket a request lands in, so they pin a
// small limit through its env key.
const LOGIN_LIMIT = 10;
beforeAll(() => {
  process.env.RATE_LOGIN_IP_LIMIT = String(LOGIN_LIMIT);
});
afterAll(() => {
  delete process.env.RATE_LOGIN_IP_LIMIT;
});
const PHONE = '01990000920';
const IP_A = '203.0.113.10';
const IP_B = '203.0.113.20';

/** Records every key the guard hands to the "Redis" side, and counts in memory. */
class CapturingRedisStorage implements ThrottlerStorage {
  readonly keys: string[] = [];
  private readonly counts = new Map<string, number>();
  async increment(key: string, ttl: number, limit: number) {
    this.keys.push(key);
    const totalHits = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, totalHits);
    return { totalHits, timeToExpire: ttl / 1000, isBlocked: totalHits > limit, timeToBlockExpire: totalHits > limit ? ttl / 1000 : 0 };
  }
}

async function appWith(opts: { trusted: string; redisReady?: boolean }) {
  const shared = new CapturingRedisStorage();
  const client = { status: opts.redisReady === false ? 'reconnecting' : 'ready' };
  const storage = new FailOpenThrottlerStorage(client as never, shared);
  const login = jest.fn(async (_dto: unknown, _ua: unknown, _ip: string) => {
    throw new UnauthorizedException('Invalid phone or password');
  });

  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 100 }], storage })],
    controllers: [AuthenticationController],
    providers: [
      { provide: AuthenticationService, useValue: { login } },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
    ],
  })
    .overrideGuard(RefreshSessionThrottleGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AccountRateLimitGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', parseTrustedProxies(opts.trusted)); // exactly what main.ts does
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
  return { app, shared, login };
}

const attempt = (app: INestApplication, xff?: string) => {
  const r = request(app.getHttpServer()).post('/auth/login').send({ phone: PHONE, password: 'wrong-password' });
  return (xff ? r.set('X-Forwarded-For', xff) : r).then((res) => res.status);
};
async function burst(app: INestApplication, n: number, xff: (i: number) => string | undefined) {
  const codes: number[] = [];
  for (let i = 0; i < n; i++) codes.push(await attempt(app, xff(i)));
  return codes;
}

// Production default: supertest connects from loopback = the trusted proxy hop.
describe('behind the trusted proxy (TRUSTED_PROXIES=loopback,uniquelocal)', () => {
  let ctx: Awaited<ReturnType<typeof appWith>>;
  beforeEach(async () => (ctx = await appWith({ trusted: 'loopback,uniquelocal' })));
  afterEach(async () => ctx.app.close());

  it('two real client IPs get separate buckets (07 §9.1)', async () => {
    const a = await burst(ctx.app, LOGIN_LIMIT + 1, () => IP_A);
    expect(a.slice(0, LOGIN_LIMIT).every((c) => c === 401)).toBe(true);
    expect(a[LOGIN_LIMIT]).toBe(429);

    // A is limited; B — another real client — is not affected at all.
    const b = await burst(ctx.app, LOGIN_LIMIT, () => IP_B);
    expect(b.every((c) => c === 401)).toBe(true);
    expect(await attempt(ctx.app, IP_B)).toBe(429);
  });

  it('a spoofed left-most X-Forwarded-For cannot open a new bucket', async () => {
    // What a client gets after a proxy appends the real address: a forged
    // prefix that changes on every request, then the real IP.
    const codes = await burst(ctx.app, LOGIN_LIMIT + 2, (i) => `198.51.100.${i}, 10.9.9.${i}, ${IP_A}`);
    expect(codes.slice(0, LOGIN_LIMIT).every((c) => c === 401)).toBe(true);
    expect(codes.slice(LOGIN_LIMIT)).toEqual([429, 429]);
  });

  it('B6 intact: the service receives the right-most untrusted address, not the forged one', async () => {
    await attempt(ctx.app, `6.6.6.6, ${IP_A}`);
    expect(ctx.login.mock.calls[0][2]).toBe(IP_A);
  });

  it('keys handed to Redis are sha256 hashes — no raw IP (07 §9.6, §11.8)', async () => {
    await burst(ctx.app, 3, () => IP_A);
    await burst(ctx.app, 3, () => IP_B);
    expect(ctx.shared.keys.length).toBeGreaterThan(0);
    for (const key of ctx.shared.keys) {
      expect(key).not.toContain(IP_A);
      expect(key).not.toContain(IP_B);
      expect(key).not.toContain('203.0.113');
      expect(key).not.toContain(PHONE);
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    }
    // Different clients → different keys (separate buckets in Redis).
    expect(new Set(ctx.shared.keys).size).toBeGreaterThanOrEqual(2);
  });
});

describe('from an UNTRUSTED peer (the peer is not a configured proxy)', () => {
  let ctx: Awaited<ReturnType<typeof appWith>>;
  // loopback is not in the list → the connecting address IS the client.
  beforeEach(async () => (ctx = await appWith({ trusted: '10.0.0.0/8' })));
  afterEach(async () => ctx.app.close());

  it('X-Forwarded-For is ignored entirely: varying it never creates a new bucket', async () => {
    const codes = await burst(ctx.app, LOGIN_LIMIT + 2, (i) => `203.0.113.${100 + i}`);
    expect(codes.slice(0, LOGIN_LIMIT).every((c) => c === 401)).toBe(true);
    expect(codes.slice(LOGIN_LIMIT)).toEqual([429, 429]);
    expect(new Set(ctx.shared.keys).size).toBe(1);
  });
});

describe('Redis unavailable (07 §9.7, §11.4)', () => {
  let ctx: Awaited<ReturnType<typeof appWith>>;
  beforeEach(async () => (ctx = await appWith({ trusted: 'loopback,uniquelocal', redisReady: false })));
  afterEach(async () => ctx.app.close());

  it('limits still apply, per real client, in memory — and nothing goes to Redis', async () => {
    const a = await burst(ctx.app, LOGIN_LIMIT + 1, () => IP_A);
    expect(a[LOGIN_LIMIT]).toBe(429);
    expect(await attempt(ctx.app, IP_B)).toBe(401);
    expect(ctx.shared.keys).toHaveLength(0);
  });

  it('login still reaches the service (no 500 from the storage)', async () => {
    expect(await attempt(ctx.app, IP_A)).toBe(401);
    expect(ctx.login).toHaveBeenCalledTimes(1);
  });
});

describe('login progressive delay over HTTP: parallel attempt → 429 LOGIN_RATE_LIMITED with Retry-After', () => {
  it('the controller turns LoginRateLimitedException into 429 + Retry-After, message only', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController],
      providers: [
        {
          provide: AuthenticationService,
          useValue: { login: jest.fn().mockRejectedValue(new LoginRateLimitedException(7)) },
        },
      ],
    })
      .overrideGuard(RefreshSessionThrottleGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AccountRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    try {
      const res = await request(app.getHttpServer()).post('/auth/login').send({ phone: PHONE, password: 'wrong-password' });
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('7');
      expect(JSON.stringify(res.body)).toContain('LOGIN_RATE_LIMITED');
      expect(JSON.stringify(res.body)).not.toContain(PHONE);
      expect(JSON.stringify(res.body)).not.toContain('stack');
    } finally {
      await app.close();
    }
  });
});
