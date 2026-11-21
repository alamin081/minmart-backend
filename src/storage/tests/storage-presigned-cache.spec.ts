jest.mock('uuid', () => ({ v4: () => 'test-uuid-0001' }));

import { StorageService } from '../storage.service';
import { RedisCacheService } from '../../redis/redis-cache.service';

describe('StorageService presigned URL caching', () => {
  function createInMemoryCache() {
    const map = new Map<string, string>();
    const ttls = new Map<string, number>();
    const client = {
      status: 'ready',
      get: jest.fn(async (k: string) => map.get(k) ?? null),
      set: jest.fn(async (k: string, v: string, _ex: string, ttl: number) => {
        map.set(k, v);
        ttls.set(k, ttl);
        return 'OK';
      }),
      exists: jest.fn(async (k: string) => (map.has(k) ? 1 : 0)),
      unlink: jest.fn(async (...keys: string[]) => {
        let count = 0;
        for (const k of keys) {
          if (map.delete(k)) count++;
        }
        return count;
      }),
      scan: jest.fn(async (_cursor: string, _m: string, pattern: string) => {
        const prefix = pattern.replace(/^mm:/, '').replace(/\*$/, '');
        const matched = [...map.keys()].filter((k) => k.startsWith(prefix)).map((k) => `mm:${k}`);
        return ['0', matched];
      }),
      ping: jest.fn(async () => 'PONG'),
      quit: jest.fn(async () => 'OK'),
      disconnect: jest.fn(),
    };
    return { map, ttls, client, cache: new RedisCacheService(client as never) };
  }

  it('caches serving URL with TTL strictly bounded below presigned expiry and invalidates on delete', async () => {
    const { cache, map, ttls } = createInMemoryCache();
    const asset = {
      id: 77,
      provider: 'DATABASE',
      object_key: 'products/1/pic.jpg',
      url: '/api/v1/product-images/file/77',
    };
    const assetRepo = {
      findOne: jest.fn(async () => asset),
      remove: jest.fn(async () => asset),
    };
    const databaseProvider = {
      delete: jest.fn(async () => undefined),
    };

    const service = new StorageService(
      assetRepo as never,
      {} as never,
      databaseProvider as never,
      cache,
    );

    const url1 = await service.getServingUrl(77, 3600);
    const url2 = await service.getServingUrl(77, 3600);

    expect(url1).toBe('/api/v1/product-images/file/77');
    expect(url2).toBe(url1);
    expect(assetRepo.findOne).toHaveBeenCalledTimes(1);
    expect(map.has('cache:media:presigned:77:3600')).toBe(true);
    // Jittered around 3000s (max 3300s, strictly < 3600s S3 signature expiry)
    expect(ttls.get('cache:media:presigned:77:3600')).toBeLessThanOrEqual(3300);

    await service.delete(77);
    expect(map.has('cache:media:presigned:77:3600')).toBe(false);
  });

  it('skips cache when expiresIn is too short (<= 600s)', async () => {
    const { cache, map } = createInMemoryCache();
    const assetRepo = {
      findOne: jest.fn(async () => ({
        id: 88,
        provider: 'DATABASE',
        object_key: 'products/1/pic.jpg',
        url: '/api/v1/product-images/file/88',
      })),
    };
    const service = new StorageService(assetRepo as never, {} as never, {} as never, cache);

    await service.getServingUrl(88, 300);
    await service.getServingUrl(88, 300);
    expect(assetRepo.findOne).toHaveBeenCalledTimes(2);
    expect(map.size).toBe(0);
  });
});
