import { ConfigService } from '@nestjs/config';
import { ThrottlerModuleOptions } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { FailOpenThrottlerStorage } from '../redis/fail-open-throttler.storage';
import { globalLimit, userOrIpTracker } from './rate-limits';

/**
 * Global rate-limit settings (ThrottlerModule.forRootAsync factory).
 *
 * AUTH-2: signed-in requests count per user (THROTTLE_USER_LIMIT,
 * default 300), anonymous ones per client IP (THROTTLE_IP_LIMIT, default
 * 600), each per THROTTLE_TTL ms (default 60 s) and per route. Before
 * AUTH-2 everything counted per IP (THROTTLE_LIMIT, 100), so customers
 * behind one carrier NAT address used up each other's allowance.
 * THROTTLE_LIMIT is no longer read. See config/rate-limits.ts.
 *
 * Storage: shared in Redis when it is up, this instance's memory when it
 * is not (FailOpenThrottlerStorage).
 */
export function getThrottlerConfig(config: ConfigService, redis: Redis | null): ThrottlerModuleOptions {
  return {
    throttlers: [
      {
        ttl: config.get<number>('THROTTLE_TTL') || 60000,
        limit: globalLimit,
        getTracker: userOrIpTracker,
      },
    ],
    storage: new FailOpenThrottlerStorage(redis),
  };
}
