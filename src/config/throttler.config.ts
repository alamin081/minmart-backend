import { ConfigService } from '@nestjs/config';
import { ThrottlerModuleOptions } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { FailOpenThrottlerStorage } from '../redis/fail-open-throttler.storage';

/**
 * Global rate-limit settings (ThrottlerModule.forRootAsync factory).
 *
 * The limit and window are the same as before B1.5 — THROTTLE_LIMIT
 * requests per THROTTLE_TTL ms, defaulting to 100 per 60 s. Only the
 * storage is new: shared in Redis when it is up, this instance's memory
 * when it is not (FailOpenThrottlerStorage).
 */
export function getThrottlerConfig(config: ConfigService, redis: Redis | null): ThrottlerModuleOptions {
  return {
    throttlers: [
      {
        ttl: config.get<number>('THROTTLE_TTL') || 60000,
        limit: config.get<number>('THROTTLE_LIMIT') || 100,
      },
    ],
    storage: new FailOpenThrottlerStorage(redis),
  };
}
