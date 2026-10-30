import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REDIS_CLIENT } from './redis.constants';
import { createRedisClient } from './redis.client';
import { RedisService } from './redis.service';

/**
 * One shared ioredis client for the whole application (B1.5).
 *
 * Global so any module can inject RedisService without importing this
 * one. With REDIS_ENABLED unset or false the client is null and every
 * consumer runs on its in-memory fallback — which is also how every
 * test suite runs, so none of them needs a Redis server.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createRedisClient(config),
    },
    RedisService,
  ],
  // REDIS_CLIENT is exported for the throttler storage, which needs the
  // raw client; everything else goes through RedisService.
  exports: [RedisService, REDIS_CLIENT],
})
export class RedisModule {}
