/**
 * FailOpenThrottlerStorage — Redis counters when Redis is usable, this
 * instance's memory otherwise; never an exception into ThrottlerGuard.
 * Plus the module wiring app.module uses, resolved through Nest DI.
 */

import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerModuleOptions, ThrottlerStorage, getStorageToken } from '@nestjs/throttler';
import { FailOpenThrottlerStorage } from '../fail-open-throttler.storage';
import { RedisModule } from '../redis.module';
import { REDIS_CLIENT } from '../redis.constants';
import { getThrottlerConfig } from '../../config/throttler.config';

const TTL = 60_000;
const LIMIT = 3;
const BLOCK = 60_000;

const REDIS_RECORD = { totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 };

function sharedStorage(impl?: () => Promise<typeof REDIS_RECORD>) {
  return { increment: jest.fn(impl ?? (() => Promise.resolve(REDIS_RECORD))) } as unknown as ThrottlerStorage & {
    increment: jest.Mock;
  };
}
const readyClient = { status: 'ready' } as never;

const storages: FailOpenThrottlerStorage[] = [];
function make(client: unknown, shared?: ThrottlerStorage) {
  const s = new FailOpenThrottlerStorage(client as never, shared);
  storages.push(s);
  return s;
}
afterEach(() => storages.splice(0).forEach((s) => s.onApplicationShutdown()));

const hit = (s: FailOpenThrottlerStorage, key = 'k') => s.increment(key, TTL, LIMIT, BLOCK, 'default');

describe('FailOpenThrottlerStorage', () => {
  it('Redis ready: counts in Redis (shared across instances)', async () => {
    const shared = sharedStorage();
    const s = make(readyClient, shared);

    await expect(hit(s)).resolves.toEqual(REDIS_RECORD);
    expect(shared.increment).toHaveBeenCalledWith('k', TTL, LIMIT, BLOCK, 'default');
  });

  it.each([
    ['disconnected', new Error("Stream isn't writeable and enableOfflineQueue options is false")],
    ['OOM under noeviction', Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'."), { name: 'ReplyError' })],
    ['a timeout', new Error('Command timed out')],
  ])('Redis failing (%s): counts in memory instead of throwing', async (_l, err) => {
    const s = make(readyClient, sharedStorage(() => Promise.reject(err)));

    await expect(hit(s)).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('limits still apply in memory: the request after the limit is blocked', async () => {
    const s = make(readyClient, sharedStorage(() => Promise.reject(new Error('down'))));

    for (let i = 0; i < LIMIT; i++) {
      await expect(hit(s)).resolves.toMatchObject({ isBlocked: false });
    }
    await expect(hit(s)).resolves.toMatchObject({ isBlocked: true });
  });

  it('client not ready: Redis is not even tried', async () => {
    const shared = sharedStorage();
    const s = make({ status: 'reconnecting' }, shared);

    await hit(s);

    expect(shared.increment).not.toHaveBeenCalled();
  });

  it('Redis disabled (no client): memory only', async () => {
    const s = make(null);
    await expect(hit(s)).resolves.toMatchObject({ totalHits: 1 });
    await expect(hit(s)).resolves.toMatchObject({ totalHits: 2 });
  });

  it('logs a fallback without the counter key', async () => {
    const s = make(readyClient, sharedStorage(() => Promise.reject(new Error('down'))));
    const warn = jest.spyOn((s as unknown as { logger: { warn: () => void } }).logger, 'warn');

    await hit(s, 'sha256-of-ip-and-route');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sha256-of-ip-and-route');
  });
});

/** Stop the in-memory store's timers; also asserts the storage type. */
function shutdown(cfg: ThrottlerModuleOptions): void {
  const storage = (cfg as { storage?: unknown }).storage;
  expect(storage).toBeInstanceOf(FailOpenThrottlerStorage);
  (storage as FailOpenThrottlerStorage).onApplicationShutdown();
}

describe('app.module throttler wiring (getThrottlerConfig through Nest DI)', () => {
  it('resolves REDIS_CLIENT from the global RedisModule and installs the fail-open storage', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        RedisModule,
        // Exactly as app.module declares it.
        ThrottlerModule.forRootAsync({ inject: [ConfigService, REDIS_CLIENT], useFactory: getThrottlerConfig }),
      ],
    }).compile();

    const storage = moduleRef.get(getStorageToken());
    expect(storage).toBeInstanceOf(FailOpenThrottlerStorage);
    expect(moduleRef.get(REDIS_CLIENT)).toBeNull(); // REDIS_ENABLED unset → disabled
    await moduleRef.close();
  });

  // AUTH-2: per user when signed in, per IP otherwise (was THROTTLE_LIMIT per IP, 100).
  it('limits: THROTTLE_TTL window (default 60 s), user 300 / IP 600 by default, env overrides', () => {
    const ctxFor = (req: Record<string, unknown>) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as never;
    const cfg = getThrottlerConfig({ get: () => undefined } as never, null) as { throttlers: Array<{ ttl: number; limit: (c: never) => number; getTracker: (r: never) => string }> };
    const t = cfg.throttlers[0];
    expect(t.ttl).toBe(60000);
    expect(t.limit(ctxFor({ user: { sub: 5 } }))).toBe(300);
    expect(t.limit(ctxFor({ ip: '203.0.113.5' }))).toBe(600);
    expect(t.getTracker({ user: { sub: 5 }, ip: '203.0.113.5' } as never)).toBe('user:5');
    expect(t.getTracker({ ip: '203.0.113.5' } as never)).toBe('ip:203.0.113.5');
    shutdown(cfg as never);

    const env: Record<string, number> = { THROTTLE_TTL: 30000 };
    const saved = { u: process.env.THROTTLE_USER_LIMIT, i: process.env.THROTTLE_IP_LIMIT };
    process.env.THROTTLE_USER_LIMIT = '7';
    process.env.THROTTLE_IP_LIMIT = '9';
    try {
      const custom = getThrottlerConfig({ get: (k: string) => env[k] } as never, null) as typeof cfg;
      expect(custom.throttlers[0].ttl).toBe(30000);
      expect(custom.throttlers[0].limit(ctxFor({ user: { sub: 5 } }))).toBe(7);
      expect(custom.throttlers[0].limit(ctxFor({}))).toBe(9);
      shutdown(custom as never);
    } finally {
      if (saved.u === undefined) delete process.env.THROTTLE_USER_LIMIT; else process.env.THROTTLE_USER_LIMIT = saved.u;
      if (saved.i === undefined) delete process.env.THROTTLE_IP_LIMIT; else process.env.THROTTLE_IP_LIMIT = saved.i;
    }
  });
});
