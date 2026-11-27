import { ConfigService } from '@nestjs/config';
import {
  TRACKING_DB_PERSIST_INTERVAL_MS,
  TrackingLocationCacheService,
  haversineMeters,
} from '../tracking-location-cache.service';
import { RedisIoAdapter } from '../redis-io.adapter';

describe('TrackingLocationCacheService', () => {
  function createMockRedisB() {
    const hashes = new Map<string, Record<string, string>>();
    const geo = new Map<string, { lng: number; lat: number }>();

    const makePipeline = () => {
      const ops: Array<() => void> = [];
      return {
        hset(key: string, fields: Record<string, string>) {
          ops.push(() => {
            hashes.set(key, { ...(hashes.get(key) ?? {}), ...fields });
          });
          return this;
        },
        expire() {
          return this;
        },
        geoadd(_key: string, lng: number, lat: number, member: string) {
          ops.push(() => {
            geo.set(member, { lng, lat });
          });
          return this;
        },
        unlink(key: string) {
          ops.push(() => {
            hashes.delete(key);
          });
          return this;
        },
        zrem(_key: string, member: string) {
          ops.push(() => {
            geo.delete(member);
          });
          return this;
        },
        exec: jest.fn(async () => {
          for (const op of ops) op();
          return [];
        }),
      };
    };

    return {
      hashes,
      geo,
      hgetall: jest.fn(async (key: string) => hashes.get(key) ?? {}),
      pipeline: jest.fn(() => makePipeline()),
    };
  }

  it('persists first ping, throttles stationary rapid pings, and persists again after >=15s or >=50m', async () => {
    const redis = createMockRedisB();
    const service = new TrackingLocationCacheService(redis as never);
    const t0 = 1_750_000_000_000;

    // 1. First ping → must persist to PostgreSQL
    const r1 = await service.recordLocation({
      deliveryId: 10,
      orderId: 500,
      agentId: 7,
      latitude: 23.7581,
      longitude: 90.3912,
      nowMs: t0,
    });
    expect(r1.shouldPersistToDb).toBe(true);
    expect(r1.cached).toBe(true);
    expect(redis.geo.get('delivery:10')).toEqual({ lng: 90.3912, lat: 23.7581 });

    // 2. 3 seconds later, moved ~5m → cached in Redis B, skipped for PostgreSQL write
    const r2 = await service.recordLocation({
      deliveryId: 10,
      orderId: 500,
      agentId: 7,
      latitude: 23.75812,
      longitude: 90.39122,
      nowMs: t0 + 3_000,
    });
    expect(r2.shouldPersistToDb).toBe(false);
    expect(r2.cached).toBe(true);

    // Latest live read returns the fresh Redis B coordinates!
    const latest = await service.getLatestLocation(10);
    expect(latest?.latitude).toBe(23.75812);
    expect(latest?.longitude).toBe(90.39122);
    expect(latest?.orderId).toBe(500);

    // 3. 5 seconds later, moved > 100m → must persist to PostgreSQL
    const r3 = await service.recordLocation({
      deliveryId: 10,
      orderId: 500,
      agentId: 7,
      latitude: 23.7595,
      longitude: 90.3912,
      nowMs: t0 + 5_000,
    });
    expect(haversineMeters(23.7581, 90.3912, 23.7595, 90.3912)).toBeGreaterThan(50);
    expect(r3.shouldPersistToDb).toBe(true);

    // 4. 16 seconds after r3, same spot → must persist because interval elapsed
    const r4 = await service.recordLocation({
      deliveryId: 10,
      orderId: 500,
      agentId: 7,
      latitude: 23.7595,
      longitude: 90.3912,
      nowMs: t0 + 5_000 + TRACKING_DB_PERSIST_INTERVAL_MS + 1_000,
    });
    expect(r4.shouldPersistToDb).toBe(true);
  });

  it('clears live Hash & GEO entry when delivery reaches terminal status', async () => {
    const redis = createMockRedisB();
    const service = new TrackingLocationCacheService(redis as never);

    await service.recordLocation({ deliveryId: 22, latitude: 23.75, longitude: 90.39 });
    expect(await service.getLatestLocation(22)).not.toBeNull();

    await service.handleDeliveryStatusChanged({ deliveryId: 22, toStatus: 'DELIVERED' });
    expect(await service.getLatestLocation(22)).toBeNull();
    expect(redis.geo.has('delivery:22')).toBe(false);
  });

  it('fails open to PostgreSQL when Redis B is disabled', async () => {
    const service = new TrackingLocationCacheService(null);
    const res = await service.recordLocation({ deliveryId: 33, latitude: 23.75, longitude: 90.39 });
    expect(res.shouldPersistToDb).toBe(true);
    expect(res.cached).toBe(false);
    await expect(service.getLatestLocation(33)).resolves.toBeNull();
  });
});

describe('RedisIoAdapter', () => {
  it('stays on default in-memory adapter when REDIS_ENABLED is not true', async () => {
    const adapter = new RedisIoAdapter({} as never);
    const config = new ConfigService({ REDIS_ENABLED: 'false' });
    await expect(adapter.connectToRedis(config)).resolves.toBe(false);
    expect(adapter.isRedisAdapterActive).toBe(false);
  });
});
