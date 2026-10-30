/**
 * Test doubles for B1.5: a shared "Redis" that several simulated backend
 * instances can point at, and a per-instance in-memory cache.
 *
 * FakeRedis behaves like RedisService does on top of a real server:
 * it can be up, down (every call fails → false / null) or out of memory
 * (writes refused, reads still answered, existing keys kept — the
 * noeviction policy).
 */

import { RedisService } from '../../redis/redis.service';

export class FakeRedis {
  readonly store = new Map<string, string>();
  mode: 'up' | 'down' | 'oom' = 'up';

  /** A RedisService-shaped view of this store, as one backend instance sees it. */
  asService(): RedisService {
    return {
      enabled: true,
      setWithTtl: async (key: string, value: string) => {
        if (this.mode !== 'up') return false;
        this.store.set(key, value);
        return true;
      },
      exists: async (key: string) => (this.mode === 'down' ? null : this.store.has(key)),
      ping: async () => this.mode !== 'down',
    } as unknown as RedisService;
  }
}

/** A minimal cache-manager stand-in: one per simulated backend instance. */
export function memoryCache() {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (k: string) => map.get(k),
    set: async (k: string, v: unknown) => {
      map.set(k, v);
      return v;
    },
  };
}
