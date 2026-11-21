import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  DEFAULT_JOB_OPTIONS,
  EmailJobPayload,
  ImageProcessingJobPayload,
  NotificationJobPayload,
  PushNotificationJobPayload,
  QUEUE_NAMES,
  SearchLogJobPayload,
} from './queues.constants';

export type QueueHealthState = 'ok' | 'disabled' | 'unavailable';

/**
 * BullMQ Producer Facade (backed by Redis A — `noeviction`, AOF).
 *
 * Every enqueue method is non-throwing and returns `true` only when BullMQ
 * accepted the job. When BullMQ is disabled (`REDIS_ENABLED !== 'true'`) or
 * Redis A is temporarily unreachable, methods return `false` so callers
 * cleanly fall back to inline execution without failing user requests.
 */
@Injectable()
export class QueuesService {
  private readonly logger = new Logger(QueuesService.name);

  constructor(
    @Optional() @InjectQueue(QUEUE_NAMES.EMAIL) private readonly emailQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.NOTIFICATION) private readonly notificationQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.SEARCH_LOG) private readonly searchLogQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.PUSH_NOTIFICATION) private readonly pushQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.IMAGE_PROCESSING) private readonly imageQueue?: Queue,
  ) {}

  get enabled(): boolean {
    return Boolean(this.emailQueue);
  }

  async enqueueEmail(payload: EmailJobPayload): Promise<boolean> {
    return this.safeAdd(this.emailQueue, payload.kind || 'send-email', payload);
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<boolean> {
    return this.safeAdd(this.notificationQueue, `notify:${payload.type}`, payload);
  }

  async enqueueSearchLog(payload: SearchLogJobPayload): Promise<boolean> {
    return this.safeAdd(this.searchLogQueue, 'log-search', payload, {
      attempts: 2,
      backoff: { type: 'exponential', delay: 1_000 },
    });
  }

  async enqueuePushNotification(payload: PushNotificationJobPayload): Promise<boolean> {
    return this.safeAdd(this.pushQueue, payload.channel || 'push', payload);
  }

  async enqueueImageProcessing(payload: ImageProcessingJobPayload): Promise<boolean> {
    return this.safeAdd(this.imageQueue, 'process-image', payload);
  }

  async checkHealth(): Promise<QueueHealthState> {
    if (!this.emailQueue) return 'disabled';
    try {
      await this.emailQueue.getJobCounts('waiting');
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }

  private async safeAdd<T>(
    queue: Queue | undefined,
    jobName: string,
    payload: T,
    overrides?: Partial<typeof DEFAULT_JOB_OPTIONS>,
  ): Promise<boolean> {
    if (!queue) return false;
    try {
      await queue.add(jobName, payload, { ...DEFAULT_JOB_OPTIONS, ...overrides });
      return true;
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(
        `BullMQ enqueue failed for "${queue.name}/${jobName}" — caller falls back (${e.name}: ${e.message})`,
      );
      return false;
    }
  }
}
