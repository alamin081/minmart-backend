/**
 * ============================================================
 * The one ioredis client
 * ============================================================
 *
 * Redis here is an accelerator, never the source of truth: PostgreSQL
 * holds session revocation, and every consumer of this client falls
 * back when it is absent. The settings below exist so that "absent"
 * is fast and harmless:
 *
 *   enableOfflineQueue: false  — while disconnected a command fails at
 *                                once instead of queueing behind the
 *                                reconnect, so no request waits on Redis.
 *   maxRetriesPerRequest: 1    — one retry, not ioredis's default 20.
 *   commandTimeout / connectTimeout = REDIS_TIMEOUT_MS
 *   retryStrategy              — keep reconnecting in the background,
 *                                backing off to 5 s, forever; when Redis
 *                                returns, the client resumes by itself.
 *   'error' listener           — mandatory: an EventEmitter 'error' with
 *                                no listener crashes the Node process.
 *
 * Nothing logged here contains the password or any key.
 */

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_KEY_PREFIX, REDIS_TIMEOUT_MS } from './redis.constants';

/** Repeated connection errors are logged at most once per this window. */
const ERROR_LOG_INTERVAL_MS = 30_000;

export function isRedisEnabled(config: ConfigService): boolean {
  const raw = config.get<string | boolean>('REDIS_ENABLED');
  return raw === true || raw === 'true';
}

/**
 * Build the client, or return null when REDIS_ENABLED is not "true".
 * Never throws and never blocks startup: the first connection attempt
 * runs in the background.
 */
export function createRedisClient(
  config: ConfigService,
  logger: Logger = new Logger('Redis'),
): Redis | null {
  if (!isRedisEnabled(config)) {
    logger.log('Redis disabled (REDIS_ENABLED is not "true"): in-memory fallbacks only');
    return null;
  }

  const client = new Redis({
    host: config.get<string>('REDIS_HOST') || '127.0.0.1',
    port: Number(config.get<string | number>('REDIS_PORT') ?? 6379),
    password: config.get<string>('REDIS_PASSWORD') || undefined,
    db: Number(config.get<string | number>('REDIS_DB') ?? 0),
    keyPrefix: REDIS_KEY_PREFIX,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: REDIS_TIMEOUT_MS,
    connectTimeout: REDIS_TIMEOUT_MS,
    retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
  });

  let lastErrorLogAt = 0;
  client.on('error', (err: Error) => {
    const now = Date.now();
    if (now - lastErrorLogAt >= ERROR_LOG_INTERVAL_MS) {
      lastErrorLogAt = now;
      logger.warn(`Redis unavailable — falling back (${err.name}: ${err.message})`);
    }
  });
  client.on('ready', () => {
    lastErrorLogAt = 0;
    logger.log('Redis connected');
  });

  // lazyConnect + an explicit connect() so a failed first attempt is a
  // handled rejection; retryStrategy keeps trying after it.
  client.connect().catch(() => undefined);

  return client;
}
