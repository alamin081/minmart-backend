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

  it('keeps the existing limits: THROTTLE_LIMIT per THROTTLE_TTL, default 100 per 60 s', () => {
    const cfg = getThrottlerConfig({ get: () => undefined } as never, null);
    expect(cfg).toMatchObject({ throttlers: [{ ttl: 60000, limit: 100 }] });
    shutdown(cfg);

    const env: Record<string, number> = { THROTTLE_TTL: 30000, THROTTLE_LIMIT: 7 };
    const custom = getThrottlerConfig({ get: (k: string) => env[k] } as never, null);
    expect(custom).toMatchObject({ throttlers: [{ ttl: 30000, limit: 7 }] });
    shutdown(custom);
  });
});
