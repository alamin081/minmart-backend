/**
 * ============================================================
 * Redis clients — Redis A (Security) & Redis B (Application Cache)
 * ============================================================
 *
 * Redis here is an accelerator, never the source of truth: PostgreSQL
 * holds sessions, catalog, orders, inventory, and payments, and every
 * consumer falls back safely when Redis is absent.
 *
 * Two isolated instances:
 *   Redis A (REDIS_CLIENT)       — Security & Coordination (`noeviction`, AOF):
 *                                  token blacklist, rate limits, login delay/gate,
 *                                  new-device markers, Pub/Sub, future locks/BullMQ.
 *   Redis B (REDIS_CACHE_CLIENT) — Application Cache (`allkeys-lru`, no AOF):
 *                                  shared Web & Mobile catalog/homepage cache.
 *
 * Nothing logged here contains passwords or raw keys.
 */

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import {
  REDIS_CACHE_TIMEOUT_MS,
  REDIS_KEY_PREFIX,
  REDIS_TIMEOUT_MS,
} from './redis.constants';

/** Repeated connection errors are logged at most once per this window. */
const ERROR_LOG_INTERVAL_MS = 30_000;

function isTruthyFlag(raw: unknown): boolean {
  return raw === true || raw === 'true';
}

export function isRedisEnabled(config: ConfigService): boolean {
  return isTruthyFlag(config.get<string | boolean>('REDIS_ENABLED'));
}

export function isRedisCacheEnabled(config: ConfigService): boolean {
  return isTruthyFlag(config.get<string | boolean>('REDIS_CACHE_ENABLED'));
}

interface RedisClientParams {
  host: string;
  port: number;
  password?: string;
  db: number;
  timeoutMs: number;
  label: string;
}

function buildRedisClient(params: RedisClientParams, logger: Logger): Redis {
  const client = new Redis({
    host: params.host,
    port: params.port,
    password: params.password || undefined,
    db: params.db,
    keyPrefix: REDIS_KEY_PREFIX,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: params.timeoutMs,
    connectTimeout: params.timeoutMs,
    retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
  });

  let lastErrorLogAt = 0;
  client.on('error', (err: Error) => {
    const now = Date.now();
    if (now - lastErrorLogAt >= ERROR_LOG_INTERVAL_MS) {
      lastErrorLogAt = now;
      logger.warn(`${params.label} unavailable — falling back (${err.name}: ${err.message})`);
    }
  });
  client.on('ready', () => {
    lastErrorLogAt = 0;
    logger.log(`${params.label} connected`);
  });

  // lazyConnect + explicit connect() so a failed first attempt is a
  // handled rejection; retryStrategy keeps trying after it.
  client.connect().catch(() => undefined);

  return client;
}

/**
 * Build Redis A (Security & Coordination), or return null when REDIS_ENABLED is not "true".
 * Never throws and never blocks startup.
 */
export function createRedisClient(
  config: ConfigService,
  logger: Logger = new Logger('Redis'),
): Redis | null {
  if (!isRedisEnabled(config)) {
    logger.log('Redis disabled (REDIS_ENABLED is not "true"): in-memory fallbacks only');
    return null;
  }

  return buildRedisClient(
    {
      host: config.get<string>('REDIS_HOST') || '127.0.0.1',
      port: Number(config.get<string | number>('REDIS_PORT') ?? 6379),
      password: config.get<string>('REDIS_PASSWORD') || undefined,
      db: Number(config.get<string | number>('REDIS_DB') ?? 0),
      timeoutMs: REDIS_TIMEOUT_MS,
      label: 'Redis',
    },
    logger,
  );
}

/**
 * Build Redis B (Application Cache), or return null when REDIS_CACHE_ENABLED is not "true".
 * Separate connection & policy (allkeys-lru, no AOF) so cache churn never impacts Redis A.
 * Never throws and never blocks startup.
 */
export function createRedisCacheClient(
  config: ConfigService,
  logger: Logger = new Logger('RedisCache'),
): Redis | null {
  if (!isRedisCacheEnabled(config)) {
    logger.log('Redis cache disabled (REDIS_CACHE_ENABLED is not "true"): PostgreSQL direct reads');
    return null;
  }

  return buildRedisClient(
    {
      host: config.get<string>('REDIS_CACHE_HOST') || '127.0.0.1',
      port: Number(config.get<string | number>('REDIS_CACHE_PORT') ?? 6380),
      password:
        config.get<string>('REDIS_CACHE_PASSWORD') ||
        config.get<string>('REDIS_PASSWORD') ||
        undefined,
      db: Number(config.get<string | number>('REDIS_CACHE_DB') ?? 0),
      timeoutMs: REDIS_CACHE_TIMEOUT_MS,
      label: 'RedisCache',
    },
    logger,
  );
}
