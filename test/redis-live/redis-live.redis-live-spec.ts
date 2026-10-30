/**
 * ============================================================
 * B1.5 — against the REAL Redis container (opt-in)
 * ============================================================
 *
 * Run:  npm run test:redis-live      (needs `docker compose up -d redis`)
 *
 * Uses the production client (createRedisClient), TokenBlacklistService
 * and FailOpenThrottlerStorage against redis:7.4.12-alpine. Password
 * from REDIS_PASSWORD in .env — never printed.
 *
 * Isolation: always logical DB 15 (the application uses DB 0), and only
 * keys this suite creates; DB 15 is flushed afterwards. Refuses to run
 * against anything but localhost.
 *
 * Not part of `npm test` / `test:integration`: those must stay green
 * with no Redis at all.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import * as dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { createRedisClient } from '../../src/redis/redis.client';
import { RedisService } from '../../src/redis/redis.service';
import { FailOpenThrottlerStorage } from '../../src/redis/fail-open-throttler.storage';
import { TokenBlacklistService } from '../../src/sessions/token-blacklist.service';
import { memoryCache } from '../../src/common/tests/redis-auth-fakes';
import { LoginAttemptsService, LoginRateLimitedException } from '../../src/authentication/login-attempts.service';

dotenv.config();

const HOST = process.env.REDIS_HOST || '127.0.0.1';
const TEST_DB = 15;
if (!['127.0.0.1', 'localhost'].includes(HOST)) {
  throw new Error(`redis-live runs only against a local Redis (got ${HOST}).`);
}
if (!process.env.REDIS_PASSWORD) {
  throw new Error('REDIS_PASSWORD is not set in .env');
}

const silent = Object.assign(new Logger('Redis'), { log: () => undefined, warn: () => undefined });
const env: Record<string, string | number> = {
  REDIS_ENABLED: 'true',
  REDIS_HOST: HOST,
  REDIS_PORT: process.env.REDIS_PORT || 6379,
  REDIS_PASSWORD: process.env.REDIS_PASSWORD,
  REDIS_DB: TEST_DB,
};
const config = { get: (k: string) => env[k] } as never;

const clients: Redis[] = [];
const storages: FailOpenThrottlerStorage[] = [];

async function instance() {
  const client = createRedisClient(config, silent)!;
  clients.push(client);
  await until(() => client.status === 'ready');
  const redis = new RedisService(client);
  const blacklist = new TokenBlacklistService(memoryCache() as never, redis);
  const throttle = new FailOpenThrottlerStorage(client);
  storages.push(throttle);
  return { client, redis, blacklist, throttle };
}

async function until(cond: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for Redis');
    await new Promise((r) => setTimeout(r, 50));
  }
}

afterAll(async () => {
  storages.forEach((s) => s.onApplicationShutdown());
  if (clients[0]) {
    expect(await clients[0].select(TEST_DB)).toBe('OK');
    await clients[0].flushdb(); // DB 15 only
  }
  for (const c of clients) c.disconnect();
});

describe('real Redis — connection', () => {
  it('authenticates and runs in the isolated DB 15', async () => {
    const a = await instance();
    await expect(a.redis.ping()).resolves.toBe(true);
    expect((a.client.options as { db?: number }).db).toBe(TEST_DB);
  });
});

describe('real Redis — blacklist write / read', () => {
  it('writes mm:bl:<jti> with the token\'s remaining lifetime as TTL', async () => {
    const a = await instance();
    const jti = `live-${randomUUID()}`;

    await expect(a.blacklist.blacklistToken(jti, 600)).resolves.toEqual({ shared: true });

    // The client adds `mm:`; read the raw key through a prefix-less view.
    // (duplicate() inherits lazyConnect, so connect it explicitly.)
    const raw = a.client.duplicate({ keyPrefix: '', lazyConnect: false });
    clients.push(raw);
    await until(() => raw.status === 'ready');
    expect(await raw.exists(`mm:bl:${jti}`)).toBe(1);
    const ttl = await raw.ttl(`mm:bl:${jti}`);
    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
  });

  it('another instance (own client, own memory) reads it from Redis', async () => {
    const a = await instance();
    const b = await instance();
    const jti = `live-${randomUUID()}`;

    await a.blacklist.blacklistToken(jti, 600);

    await expect(b.blacklist.isBlacklisted(jti)).resolves.toBe(true);
    await expect(b.blacklist.isBlacklisted(`never-${randomUUID()}`)).resolves.toBe(false);
  });
});

describe('real Redis — shared rate-limit counters', () => {
  it('two instances count against ONE limit through Redis', async () => {
    const a = await instance();
    const b = await instance();
    const key = `live-${randomUUID()}`;
    const hit = (s: FailOpenThrottlerStorage) => s.increment(key, 60_000, 3, 60_000, 'default');

    await expect(hit(a.throttle)).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
    await expect(hit(b.throttle)).resolves.toMatchObject({ totalHits: 2, isBlocked: false });
    await expect(hit(a.throttle)).resolves.toMatchObject({ totalHits: 3, isBlocked: false });
    await expect(hit(b.throttle)).resolves.toMatchObject({ isBlocked: true }); // 4th, on the other instance
  });

  it('counter keys carry the mm: prefix and an expiry', async () => {
    const a = await instance();
    const key = `live-${randomUUID()}`;
    await a.throttle.increment(key, 60_000, 3, 60_000, 'default');

    const raw = a.client.duplicate({ keyPrefix: '', lazyConnect: false });
    clients.push(raw);
    await until(() => raw.status === 'ready');
    const hitsKey = `mm:{${key}:default}:hits`;
    expect(await raw.exists(hitsKey)).toBe(1);
    expect(await raw.pttl(hitsKey)).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// B7 — login attempts on the real server; key hygiene; noeviction
// ═══════════════════════════════════════════════════════════════

class RecordingAttempts extends LoginAttemptsService {
  readonly slept: number[] = [];
  protected sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    return Promise.resolve();
  }
}
const jwtConfig = { get: (k: string) => (k === 'JWT_SECRET' ? 'redis-live-jwt-secret' : undefined) } as never;
const LIVE_PHONE = `0199${String(Date.now()).slice(-7)}`;
const LIVE_IP = '203.0.113.77';

async function rawClient(a: { client: Redis }) {
  const raw = a.client.duplicate({ keyPrefix: '', lazyConnect: false });
  clients.push(raw);
  await until(() => raw.status === 'ready');
  return raw;
}

describe('real Redis — B7 login attempts (Lua, shared, hashed)', () => {
  it('two instances share ONE failure count per phone: 1, 2, 4 s across instances', async () => {
    const a = new RecordingAttempts((await instance()).client, jwtConfig);
    const b = new RecordingAttempts((await instance()).client, jwtConfig);
    for (const [svc, ip] of [[a, '203.0.113.1'], [b, '203.0.113.2'], [a, '203.0.113.3']] as const) {
      const t = await svc.begin(LIVE_PHONE, ip);
      await t.fail();
      await t.release();
    }
    expect([...a.slept, ...b.slept].sort((x, y) => x - y)).toEqual([1_000, 2_000, 4_000]);
    expect(a.memory.entries.size + b.memory.entries.size).toBe(0); // all of it in Redis, none in memory
  });

  it('the (phone, IP) gate is shared: instance B gets 429 while instance A holds the same pair', async () => {
    const a = new RecordingAttempts((await instance()).client, jwtConfig);
    const b = new RecordingAttempts((await instance()).client, jwtConfig);
    const held = await a.begin(LIVE_PHONE, LIVE_IP);
    await expect(b.begin(LIVE_PHONE, LIVE_IP)).rejects.toBeInstanceOf(LoginRateLimitedException);
    await expect(b.begin(LIVE_PHONE, '198.51.100.9')).resolves.toBeDefined(); // another IP: never blocked
    await held.release();
    await expect(b.begin(LIVE_PHONE, LIVE_IP)).resolves.toBeDefined();
  });

  it('keys: mm: prefix, an expiry, HMAC hex — no raw phone or IP; success deletes them', async () => {
    const inst = await instance();
    const svc = new RecordingAttempts(inst.client, jwtConfig);
    const raw = await rawClient(inst);
    const phone = `0199${String(Date.now() + 1).slice(-7)}`;

    const t = await svc.begin(phone, LIVE_IP);
    await t.fail();
    const keys = await raw.keys('mm:login:*');
    expect(keys.length).toBeGreaterThanOrEqual(2);
    for (const k of keys) {
      expect(k).toMatch(/^mm:login:(fail|gate):[0-9a-f]{64}$/);
      expect(k).not.toContain(phone);
      expect(k).not.toContain(LIVE_IP);
      expect(await raw.pttl(k)).toBeGreaterThan(0);
      expect(await raw.pttl(k)).toBeLessThanOrEqual(15 * 60_000);
    }
    await t.release();

    const before = (await raw.keys('mm:login:fail:*')).length;
    const ok = await svc.begin(phone, LIVE_IP);
    await ok.succeed();
    expect((await raw.keys('mm:login:fail:*')).length).toBe(before - 1); // this phone's count is gone
  });
});

describe('real Redis — key hygiene and policy (07 §11.7, §11.8; §11.9 adjusted for noeviction)', () => {
  it('every key this suite wrote is mm:-prefixed and carries a TTL; none contains a phone number or test IP', async () => {
    const inst = await instance();
    const raw = await rawClient(inst);
    const keys = await raw.keys('*');
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k.startsWith('mm:')).toBe(true);
      expect(await raw.pttl(k)).toBeGreaterThan(0); // -1 would be "no expiry"
      expect(k).not.toMatch(/01\d{9}/);
      expect(k).not.toMatch(/203\.0\.113\.|198\.51\.100\./);
    }
  });

  it('the server runs maxmemory-policy noeviction (the configured policy; volatile-lru tests do not apply)', async () => {
    const inst = await instance();
    const raw = await rawClient(inst);
    const [, policy] = (await raw.config('GET', 'maxmemory-policy')) as [string, string];
    expect(policy).toBe('noeviction');
  });
});

describe('real Redis — B7b-1 accurate Retry-After (Lua state e/d)', () => {
  it('in flight: Retry-After is the next delay + margin (2 s on a fresh phone), not the 30 s hold', async () => {
    const svc = new RecordingAttempts((await instance()).client, jwtConfig);
    const phone = `0199${String(Date.now() + 7).slice(-7)}`;
    const held = await svc.begin(phone, LIVE_IP);
    const err = await svc.begin(phone, LIVE_IP).catch((e) => e);
    expect(err).toBeInstanceOf(LoginRateLimitedException);
    expect(err.retryAfterSeconds).toBe(2);
    await held.release();
  });

  it('after two failures the in-flight hint grows with the next delay (4 s + 1 s margin)', async () => {
    const svc = new RecordingAttempts((await instance()).client, jwtConfig);
    const phone = `0199${String(Date.now() + 9).slice(-7)}`;
    for (const ip of ['198.51.100.31', '198.51.100.32']) {
      const t = await svc.begin(phone, ip);
      await t.fail();
      await t.release();
    }
    const held = await svc.begin(phone, LIVE_IP);
    const err = await svc.begin(phone, LIVE_IP).catch((e) => e);
    expect(err.retryAfterSeconds).toBe(5);
    await held.release();
    expect(svc.slept).toEqual([1_000, 2_000]); // delays unchanged
  });
});
