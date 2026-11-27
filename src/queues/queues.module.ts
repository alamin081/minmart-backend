import { DynamicModule, Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from '../notifications/entities/notification.entity';
import { SearchLog } from '../search/entities/search-log.entity';
import { BULLMQ_PREFIX, DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from './queues.constants';
import { QueuesService } from './queues.service';
import { EmailProcessor } from './processors/email.processor';
import { NotificationProcessor } from './processors/notification.processor';
import { SearchLogProcessor } from './processors/search-log.processor';
import { PushNotificationProcessor } from './processors/push-notification.processor';
import { ImageProcessingProcessor } from './processors/image-processing.processor';

export function isBullMqEnabledFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REDIS_ENABLED === 'true' && env.REDIS_BULLMQ_ENABLED !== 'false';
}

/**
 * Global BullMQ Async Queues Module (backed by Redis A — `noeviction`, AOF).
 *
 * Uses dedicated BullMQ Redis connection options (`maxRetriesPerRequest: null`,
 * `prefix: 'mm:bull'`, no ioredis `keyPrefix`), completely isolated from both
 * Wave 1 `REDIS_CLIENT` and Redis B cache.
 *
 * When `REDIS_ENABLED !== 'true'` (including unit/E2E tests), BullMQ queues
 * and workers are NOT registered, and `QueuesService` runs in zero-overhead
 * inline-fallback mode.
 */
@Global()
@Module({})
export class QueuesModule {
  static forRoot(): DynamicModule {
    const logger = new Logger(QueuesModule.name);
    if (!isBullMqEnabledFromEnv()) {
      logger.log('BullMQ queues disabled (REDIS_ENABLED != true): services will use inline fallbacks');
      return {
        module: QueuesModule,
        providers: [QueuesService],
        exports: [QueuesService],
      };
    }

    return {
      module: QueuesModule,
      imports: [
        BullModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (config: ConfigService) => ({
            prefix: BULLMQ_PREFIX,
            defaultJobOptions: DEFAULT_JOB_OPTIONS,
            connection: {
              host: config.get<string>('REDIS_HOST') || '127.0.0.1',
              port: Number(config.get<string | number>('REDIS_PORT') ?? 6379),
              password: config.get<string>('REDIS_PASSWORD') || undefined,
              db: Number(config.get<string | number>('REDIS_DB') ?? 0),
              maxRetriesPerRequest: null,
              enableReadyCheck: false,
              connectTimeout: 1_500,
              retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
            },
          }),
        }),
        BullModule.registerQueue(
          { name: QUEUE_NAMES.EMAIL },
          { name: QUEUE_NAMES.NOTIFICATION },
          { name: QUEUE_NAMES.SEARCH_LOG },
          { name: QUEUE_NAMES.PUSH_NOTIFICATION },
          { name: QUEUE_NAMES.IMAGE_PROCESSING },
        ),
        TypeOrmModule.forFeature([Notification, SearchLog]),
      ],
      providers: [
        QueuesService,
        EmailProcessor,
        NotificationProcessor,
        SearchLogProcessor,
        PushNotificationProcessor,
        ImageProcessingProcessor,
      ],
      exports: [QueuesService],
    };
  }
}
