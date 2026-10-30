import { Controller, Get } from '@nestjs/common';
import { Public } from '../decorators/public.decorator';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { RedisService } from '../../redis/redis.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
  ) {}

  /**
   * Redis down is "degraded", never "down": every Redis consumer falls
   * back and the application keeps serving. It is reported so it gets
   * noticed, not because anything stops.
   */
  @Public()
  @Get()
  @ApiOperation({ summary: 'Health check — app + database + redis' })
  async check() {
    const dbHealthy = await this.checkDatabase();
    const redis = await this.checkRedis();

    return {
      status: dbHealthy && redis !== 'unavailable' ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      checks: {
        app: 'ok',
        database: dbHealthy ? 'ok' : 'error',
        redis,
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
}
