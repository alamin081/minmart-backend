import { DistributedLockService } from '../distributed-lock.service';

describe('DistributedLockService', () => {
  function createMockRedis() {
    const store = new Map<string, string>();
    return {
      store,
      set: jest.fn(async (key: string, val: string, _px: string, _ttl: number, nx: string) => {
        if (nx === 'NX' && store.has(key)) return null;
        store.set(key, val);
        return 'OK';
      }),
      eval: jest.fn(async (script: string, _numKeys: number, key: string, token: string) => {
        if (store.get(key) !== token) return 0;
        if (script.includes('del')) {
          store.delete(key);
          return 1;
        }
        if (script.includes('pexpire')) {
          return 1;
        }
        return 0;
      }),
    };
  }

  it('allows only one concurrent holder for the same lock name', async () => {
    const redis = createMockRedis();
    const lock = new DistributedLockService(redis as never);

    const a = await lock.acquire('cron:sessions-cleanup', 60_000);
    const b = await lock.acquire('cron:sessions-cleanup', 60_000);

    expect(a.acquired).toBe(true);
    expect(a.handle).not.toBeNull();
    expect(b.acquired).toBe(false);
    expect(b.unavailable).toBe(false);
    expect(b.handle).toBeNull();

    // Releasing with a forged token must fail
    await expect(lock.release({ key: a.handle!.key, token: 'wrong-token' })).resolves.toBe(false);
    expect(redis.store.size).toBe(1);

    // Releasing with the real owner token succeeds
    await expect(lock.release(a.handle)).resolves.toBe(true);
    expect(redis.store.size).toBe(0);
  });

  it('extends lease only for the valid owner token', async () => {
    const redis = createMockRedis();
    const lock = new DistributedLockService(redis as never);

    const a = await lock.acquire('cron:auto-collections-refresh', 30_000);
    await expect(lock.extend(a.handle, 60_000)).resolves.toBe(true);
    await expect(lock.extend({ key: a.handle!.key, token: 'other' }, 60_000)).resolves.toBe(false);
  });

  it('withLock runs exclusively and releases even when fn throws', async () => {
    const redis = createMockRedis();
    const lock = new DistributedLockService(redis as never);

    const ok = await lock.withLock('cron:job', 30_000, async () => 'done');
    expect(ok).toEqual({ executed: true, skipped: false, fallback: false, value: 'done' });
    expect(redis.store.size).toBe(0);

    await expect(
      lock.withLock('cron:job', 30_000, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(redis.store.size).toBe(0);
  });

  it('skips cleanly when another replica holds the lock', async () => {
    const redis = createMockRedis();
    const lock = new DistributedLockService(redis as never);

    const holder = await lock.acquire('cron:job', 30_000);
    const fn = jest.fn(async () => 'should-not-run');

    const res = await lock.withLock('cron:job', 30_000, fn);
    expect(res).toEqual({ executed: false, skipped: true, fallback: false });
    expect(fn).not.toHaveBeenCalled();

    await lock.release(holder.handle);
  });

  it('falls back to single-instance execution when Redis is disabled or unreachable', async () => {
    const disabled = new DistributedLockService(null);
    const fn = jest.fn(async () => 42);

    const res = await disabled.withLock('cron:job', 30_000, fn);
    expect(res).toEqual({ executed: true, skipped: false, fallback: true, value: 42 });

    const skipped = await disabled.withLock('cron:job', 30_000, fn, {
      fallbackWhenUnavailable: false,
    });
    expect(skipped).toEqual({ executed: false, skipped: true, fallback: false });
  });
});
