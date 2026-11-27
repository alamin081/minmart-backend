import { Controller, Get, Optional } from '@nestjs/common';
import { Public } from '../decorators/public.decorator';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { RedisService } from '../../redis/redis.service';
import { RedisCacheService } from '../../redis/redis-cache.service';
import { QueuesService } from '../../queues/queues.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    @Optional()
    private readonly redisCache?: RedisCacheService,
    @Optional()
    private readonly queues?: QueuesService,
  ) {}

  /**
   * Redis down is "degraded", never "down": every Redis consumer falls
   * back and the application keeps serving. It is reported so it gets
   * noticed, not because anything stops.
   */
  @Public()
  @Get()
  @ApiOperation({ summary: 'Health check — app + database + redis + redis_cache + queues' })
  async check() {
    const [dbHealthy, redis, redisCache, queues] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkRedisCache(),
      this.checkQueues(),
    ]);

    const healthy =
      dbHealthy &&
      redis !== 'unavailable' &&
      redisCache !== 'unavailable' &&
      queues !== 'unavailable';

    return {
      status: healthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      checks: {
        app: 'ok',
        database: dbHealthy ? 'ok' : 'error',
        redis,
        redis_cache: redisCache,
        queues,
      },
    };
  }

  private async checkDatabase(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  private async checkRedis(): Promise<'ok' | 'unavailable' | 'disabled'> {
    if (!this.redis.enabled) return 'disabled';
    return (await this.redis.ping()) ? 'ok' : 'unavailable';
  }

  private async checkRedisCache(): Promise<'ok' | 'unavailable' | 'disabled'> {
    if (!this.redisCache || !this.redisCache.enabled) return 'disabled';
    return (await this.redisCache.ping()) ? 'ok' : 'unavailable';
  }

  private async checkQueues(): Promise<'ok' | 'unavailable' | 'disabled'> {
    if (!this.queues) return 'disabled';
    return this.queues.checkHealth();
  }
}
