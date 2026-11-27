import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type Redis from 'ioredis';
import { REDIS_CACHE_CLIENT } from '../redis/redis.constants';

const LIVE_LOCATION_TTL_SECONDS = 6 * 60 * 60; // 6 hours
export const TRACKING_DB_PERSIST_INTERVAL_MS = 15_000; // 15 seconds
export const TRACKING_DB_PERSIST_DISTANCE_METERS = 50; // 50 meters
const GEO_KEY = 'cache:tracking:deliveries:geo';
const TERMINAL_DELIVERY_STATUSES = new Set(['DELIVERED', 'FAILED', 'CANCELLED']);

export interface LiveLocationRecord {
  deliveryId: number;
  orderId: number | null;
  agentId: number | null;
  latitude: number;
  longitude: number;
  timestamp: Date;
}

export interface RecordLocationResult {
  shouldPersistToDb: boolean;
  cached: boolean;
  timestamp: Date;
}

/** Haversine distance in meters between two WGS84 coordinates. */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Live Delivery GPS Cache backed by Redis B (`minmart-redis-cache`, allkeys-lru).
 *
 * - Stores latest delivery coordinates in a Redis Hash + GEO index for sub-2ms
 *   `GET /tracking/:deliveryId/live` reads across Web & Mobile.
 * - Throttles PostgreSQL `tracking_logs` writes during high-frequency WebSocket
 *   streams (persisting on first ping, >=15s elapsed, >=50m moved, or Redis miss)
 *   while broadcasting every update in real time.
 * - Automatically removes live entries when a delivery reaches a terminal state.
 * - Always fails open to PostgreSQL if Redis B is disabled or unreachable.
 */
@Injectable()
export class TrackingLocationCacheService {
  private readonly logger = new Logger(TrackingLocationCacheService.name);

  constructor(
    @Optional() @Inject(REDIS_CACHE_CLIENT) private readonly client: Redis | null = null,
  ) {}

  private hashKey(deliveryId: number): string {
    return `cache:tracking:delivery:${deliveryId}`;
  }

  private geoMember(deliveryId: number): string {
    return `delivery:${deliveryId}`;
  }

  async recordLocation(params: {
    deliveryId: number;
    orderId?: number;
    agentId?: number;
    latitude: number;
    longitude: number;
    nowMs?: number;
    forcePersist?: boolean;
  }): Promise<RecordLocationResult> {
    const nowMs = params.nowMs ?? Date.now();
    const timestamp = new Date(nowMs);

    if (!this.client) {
      return { shouldPersistToDb: true, cached: false, timestamp };
    }

    const key = this.hashKey(params.deliveryId);
    try {
      const existing = await this.client.hgetall(key);
      let shouldPersistToDb = Boolean(params.forcePersist);

      if (!shouldPersistToDb) {
        const lastPersistedAt = Number(existing?.lastPersistedAt || 0);
        const lastLat = Number(existing?.lastPersistedLat);
        const lastLng = Number(existing?.lastPersistedLng);

        if (!lastPersistedAt || Number.isNaN(lastLat) || Number.isNaN(lastLng)) {
          shouldPersistToDb = true;
        } else if (nowMs - lastPersistedAt >= TRACKING_DB_PERSIST_INTERVAL_MS) {
          shouldPersistToDb = true;
        } else {
          const movedMeters = haversineMeters(lastLat, lastLng, params.latitude, params.longitude);
          if (movedMeters >= TRACKING_DB_PERSIST_DISTANCE_METERS) {
            shouldPersistToDb = true;
          }
        }
      }

      const fields: Record<string, string> = {
        latitude: String(params.latitude),
        longitude: String(params.longitude),
        updatedAt: String(nowMs),
      };
      if (params.orderId !== undefined) fields.orderId = String(params.orderId);
      if (params.agentId !== undefined) fields.agentId = String(params.agentId);
      if (shouldPersistToDb) {
        fields.lastPersistedAt = String(nowMs);
        fields.lastPersistedLat = String(params.latitude);
        fields.lastPersistedLng = String(params.longitude);
      }

      const pipe = this.client.pipeline();
      pipe.hset(key, fields);
      pipe.expire(key, LIVE_LOCATION_TTL_SECONDS);
      // Redis GEOADD expects longitude before latitude
      pipe.geoadd(GEO_KEY, params.longitude, params.latitude, this.geoMember(params.deliveryId));
      pipe.expire(GEO_KEY, LIVE_LOCATION_TTL_SECONDS);
      await pipe.exec();

      return { shouldPersistToDb, cached: true, timestamp };
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`Tracking Redis cache write failed (${e.name}: ${e.message})`);
      return { shouldPersistToDb: true, cached: false, timestamp };
    }
  }

  async getLatestLocation(deliveryId: number): Promise<LiveLocationRecord | null> {
    if (!this.client) return null;
    try {
      const data = await this.client.hgetall(this.hashKey(deliveryId));
      if (!data || !data.latitude || !data.longitude || !data.updatedAt) {
        return null;
      }
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      const updatedAt = Number(data.updatedAt);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(updatedAt)) {
        return null;
      }
      return {
        deliveryId,
        orderId: data.orderId ? Number(data.orderId) : null,
        agentId: data.agentId ? Number(data.agentId) : null,
        latitude,
        longitude,
        timestamp: new Date(updatedAt),
      };
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`Tracking Redis cache read failed (${e.name}: ${e.message})`);
      return null;
    }
  }

  async clearDelivery(deliveryId: number): Promise<void> {
    if (!this.client) return;
    try {
      const pipe = this.client.pipeline();
      pipe.unlink(this.hashKey(deliveryId));
      pipe.zrem(GEO_KEY, this.geoMember(deliveryId));
      await pipe.exec();
    } catch {
      // TTL expires automatically
    }
  }

  @OnEvent('delivery.status_changed', { async: true })
  async handleDeliveryStatusChanged(payload?: {
    deliveryId?: number;
    toStatus?: string;
    status?: string;
  }): Promise<void> {
    const status = String(payload?.toStatus || payload?.status || '').toUpperCase();
    if (payload?.deliveryId && TERMINAL_DELIVERY_STATUSES.has(status)) {
      await this.clearDelivery(payload.deliveryId);
    }
  }
}
