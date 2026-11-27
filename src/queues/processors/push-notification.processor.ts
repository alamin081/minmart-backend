import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PushNotificationJobPayload, QUEUE_NAMES } from '../queues.constants';

export interface PushProcessResult {
  delivered: boolean;
  skippedReason?: string;
  channel: string;
  userId: number;
}

/**
 * Push notification worker (FCM / Expo Push feature-gated).
 * Validates every job payload strictly so malformed jobs surface in BullMQ's
 * failed DLQ, while cleanly reporting `provider_not_configured` until
 * `PUSH_PROVIDER` + device push tokens are configured.
 */
@Processor(QUEUE_NAMES.PUSH_NOTIFICATION, { concurrency: 5 })
export class PushNotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(PushNotificationProcessor.name);

  async process(job: Job<PushNotificationJobPayload>): Promise<PushProcessResult> {
    const { userId, title, body, channel = 'order' } = job.data ?? ({} as PushNotificationJobPayload);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new Error(`Invalid push job ${job.id}: userId must be a positive integer`);
    }
    if (!title?.trim() || !body?.trim()) {
      throw new Error(`Invalid push job ${job.id}: title and body are required`);
    }

    const provider = (process.env.PUSH_PROVIDER || '').trim().toLowerCase();
    if (!provider) {
      this.logger.debug(
        `Push job ${job.id} validated for user=${userId} channel=${channel} (feature-gated: PUSH_PROVIDER not configured)`,
      );
      return { delivered: false, skippedReason: 'provider_not_configured', channel, userId };
    }

    this.logger.warn(
      `Push job ${job.id} for user=${userId}: provider "${provider}" is not yet wired for transport`,
    );
    return { delivered: false, skippedReason: `unsupported_provider:${provider}`, channel, userId };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PushNotificationJobPayload> | undefined, err: Error): void {
    this.logger.warn(`Push job ${job?.id ?? 'unknown'} failed: ${err.message}`);
  }
}
