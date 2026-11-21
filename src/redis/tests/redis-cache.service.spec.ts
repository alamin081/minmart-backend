import { RedisCacheService } from '../redis-cache.service';
import { CACHE_KEYS, hashCacheQuery, sanitizeCacheSegment } from '../cache-keys';
import { REDIS_KEY_PREFIX } from '../redis.constants';

function makeMockRedis(overrides: Record<string, unknown> = {}) {
  const store = new Map<string, { value: string; ttl: number }>();
  const client = {
    status: 'ready',
    get: jest.fn(async (key: string) => store.get(key)?.value ?? null),
    set: jest.fn(async (key: string, value: string, _ex: string, ttl: number) => {
      store.set(key, { value, ttl });
      return 'OK';
    }),
    exists: jest.fn(async (key: string) => (store.has(key) ? 1 : 0)),
    unlink: jest.fn(async (...keys: string[]) => {
      let n = 0;
      for (const k of keys) {
        if (store.delete(k)) n++;
      }
      return n;
    }),
    scan: jest.fn(async (_cursor: string, _m: string, pattern: string) => {
      // Simulate real ioredis SCAN behavior: pattern starts with `mm:`,
      // returned keys include the `mm:` prefix.
      const prefix = pattern.replace(/\*$/, '');
      const rawPrefix = prefix.startsWith(REDIS_KEY_PREFIX)
        ? prefix.slice(REDIS_KEY_PREFIX.length)
        : prefix;
      const matches = [...store.keys()]
        .filter((k) => k.startsWith(rawPrefix))
        .map((k) => `${REDIS_KEY_PREFIX}${k}`);
      return ['0', matches];
    }),
    ping: jest.fn(async () => 'PONG'),
    quit: jest.fn(async () => 'OK'),
    disconnect: jest.fn(),
    ...overrides,
  };
  return { client, store };
}

describe('RedisCacheService', () => {
  describe('cache hit / miss / TTL jitter', () => {
    it('stores JSON on miss and serves cached value on hit without calling loader again', async () => {
      const { client } = makeMockRedis();
      const cache = new RedisCacheService(client as never);
      const loader = jest.fn(async () => ({ items: [1, 2, 3] }));

      const first = await cache.getOrSet(CACHE_KEYS.brands(), 900, loader);
      const second = await cache.getOrSet(CACHE_KEYS.brands(), 900, loader);

      expect(first).toEqual({ items: [1, 2, 3] });
      expect(second).toEqual({ items: [1, 2, 3] });
      expect(loader).toHaveBeenCalledTimes(1);

      const metrics = cache.getMetrics();
      expect(metrics.misses).toBe(1);
      expect(metrics.hits).toBe(1);
      expect(metrics.sets).toBe(1);
      expect(metrics.hitRate).toBe(50);
    });

    it('applies symmetric ±10% TTL jitter and never returns < 1s', () => {
      const cache = new RedisCacheService(null);
      for (let i = 0; i < 50; i++) {
        const ttl = cache.applyJitter(300, 0.1);
        expect(ttl).toBeGreaterThanOrEqual(270);
        expect(ttl).toBeLessThanOrEqual(330);
      }
      expect(cache.applyJitter(0.2, 0.1)).toBe(1);
    });
  });

  describe('single-flight stampede protection', () => {
    it('coalesces 20 concurrent misses for the same key into a single loader execution', async () => {
      const { client } = makeMockRedis();
      const cache = new RedisCacheService(client as never);

      let resolveLoader!: (v: { ok: true }) => void;
      const loader = jest.fn(
        () => new Promise<{ ok: true }>((resolve) => { resolveLoader = resolve; }),
      );

      const promises = Array.from({ length: 20 }, () =>
        cache.getOrSet(CACHE_KEYS.homepageCollections(10), 150, loader),
      );

      // Flush microtasks so all 20 callers pass the initial cache.get()
      await new Promise((r) => setTimeout(r, 10));
      resolveLoader({ ok: true });

      const results = await Promise.all(promises);
      expect(results).toHaveLength(20);
      expect(results.every((r) => r.ok)).toBe(true);
      expect(loader).toHaveBeenCalledTimes(1);
      expect(cache.getMetrics().inFlightCount).toBe(0);
    });
  });

  describe('staff bypass', () => {
    it('never reads from or writes to Redis when bypass=true', async () => {
      const { client } = makeMockRedis();
      const cache = new RedisCacheService(client as never);
      const loader = jest.fn(async () => ({ id: 1, cost_price: 42 }));

      const res = await cache.getOrSet(CACHE_KEYS.productDetail(1), 120, loader, { bypass: true });

      expect(res).toEqual({ id: 1, cost_price: 42 });
      expect(client.get).not.toHaveBeenCalled();
      expect(client.set).not.toHaveBeenCalled();
      expect(cache.getMetrics().bypasses).toBe(1);
    });
  });

  describe('deleteByPrefix (SCAN + UNLINK keyPrefix handling)', () => {
    it('strips mm: prefix from SCAN results before UNLINK so keys are deleted cleanly', async () => {
      const { client, store } = makeMockRedis();
      const cache = new RedisCacheService(client as never);

      await cache.set(CACHE_KEYS.homepageCollections(10), [1], 150, 0);
      await cache.set(CACHE_KEYS.collectionBySlug('fresh-produce'), { id: 2 }, 180, 0);
      await cache.set(CACHE_KEYS.brands(), [{ id: 1 }], 900, 0);

      const removed = await cache.deleteByPrefix('cache:public:collections:');
      expect(removed).toBe(2);
      expect(store.has(CACHE_KEYS.homepageCollections(10))).toBe(false);
      expect(store.has(CACHE_KEYS.collectionBySlug('fresh-produce'))).toBe(false);
      expect(store.has(CACHE_KEYS.brands())).toBe(true);
    });
  });

  describe('graceful degradation when Redis B is disabled or failing', () => {
    it('falls back to loader when client is null (disabled)', async () => {
      const cache = new RedisCacheService(null);
      const loader = jest.fn(async () => ['ok']);

      await expect(cache.getOrSet('k', 60, loader)).resolves.toEqual(['ok']);
      expect(cache.enabled).toBe(false);
      expect(cache.ready).toBe(false);
      await expect(cache.ping()).resolves.toBe(false);
    });

    it('falls back to loader without throwing when Redis GET/SET rejects', async () => {
      const { client } = makeMockRedis({
        get: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
        set: jest.fn().mockRejectedValue(new Error('Command timed out')),
      });
      const cache = new RedisCacheService(client as never);
      const loader = jest.fn(async () => ({ fresh: true }));

      await expect(cache.getOrSet(CACHE_KEYS.tags(), 900, loader)).resolves.toEqual({ fresh: true });
      expect(loader).toHaveBeenCalledTimes(1);
      expect(cache.getMetrics().errors).toBe(2);
    });
  });

  describe('key hygiene and injection prevention', () => {
    it('sanitizes control chars, colons, and wildcards in segments', () => {
      expect(sanitizeCacheSegment('HERO_TOP:*?[]\n')).toBe('hero_top_____');
      expect(sanitizeCacheSegment('HERO\tTOP')).toBe('hero_top');
      expect(CACHE_KEYS.collectionBySlug('fresh:deals*')).toBe('cache:public:collections:slug:fresh_deals_');
    });

    it('hashes arbitrary Bangla/Unicode search queries deterministically', () => {
      const k1 = CACHE_KEYS.searchSuggestions('চাল ডাল', 10);
      const k2 = CACHE_KEYS.searchSuggestions('  চাল ডাল  ', 10);
      expect(k1).toBe(k2);
      expect(k1).toMatch(/^cache:search:suggestions:[0-9a-f]{32}:10$/);
      expect(hashCacheQuery('Rice')).toBe(hashCacheQuery('rice'));
    });
  });
});
