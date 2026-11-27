import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REDIS_CACHE_CLIENT, REDIS_CLIENT } from './redis.constants';
import { createRedisCacheClient, createRedisClient } from './redis.client';
import { RedisService } from './redis.service';
import { RedisCacheService } from './redis-cache.service';
import { CacheInvalidationService } from './cache-invalidation.service';
import { DistributedLockService } from './distributed-lock.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';

/**
 * Shared Redis infrastructure (Global):
 *
 * - Redis A (`REDIS_CLIENT` + `RedisService`): Security & Coordination (`noeviction`, AOF).
 *   Powers token blacklist, rate limiting, login delay/gate, new-device markers, Pub/Sub.
 * - Redis B (`REDIS_CACHE_CLIENT` + `RedisCacheService`): Application Cache (`allkeys-lru`, no AOF).
 *   Powers shared Web & Mobile catalog/homepage cache with fail-open fallback to PostgreSQL.
 * - `CacheInvalidationService`: EventEmitter2 + Redis Pub/Sub invalidation coordinator.
 *
 * When REDIS_ENABLED / REDIS_CACHE_ENABLED are unset or false (including in unit/e2e tests),
 * clients are `null` and every consumer runs on its in-memory or PostgreSQL fallback.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createRedisClient(config),
    },
    {
      provide: REDIS_CACHE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createRedisCacheClient(config),
    },
    RedisService,
    RedisCacheService,
    CacheInvalidationService,
    DistributedLockService,
    IdempotencyService,
  ],
  exports: [
    RedisService,
    REDIS_CLIENT,
    RedisCacheService,
    REDIS_CACHE_CLIENT,
    DistributedLockService,
    IdempotencyService,
  ],
})
export class RedisModule {}
