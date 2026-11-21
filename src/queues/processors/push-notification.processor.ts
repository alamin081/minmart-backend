import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PushNotificationJobPayload, QUEUE_NAMES } from '../queues.constants';

/**
 * Push notification worker scaffold (FCM / Expo Push ready).
 * Processes push dispatch jobs asynchronously with BullMQ retry/backoff
 * once device push tokens and provider credentials are wired in.
 */
@Processor(QUEUE_NAMES.PUSH_NOTIFICATION, { concurrency: 5 })
export class PushNotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(PushNotificationProcessor.name);

  async process(job: Job<PushNotificationJobPayload>): Promise<{ delivered: boolean; skippedReason: string }> {
    this.logger.debug(
      `Push job ${job.id} queued for user=${job.data.userId} channel=${job.data.channel ?? 'general'} (push provider not configured yet)`,
    );
    return { delivered: false, skippedReason: 'provider_not_configured' };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PushNotificationJobPayload> | undefined, err: Error): void {
    this.logger.warn(`Push job ${job?.id ?? 'unknown'} failed: ${err.message}`);
  }
}
