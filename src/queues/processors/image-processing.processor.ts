import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ImageProcessingJobPayload, QUEUE_NAMES } from '../queues.constants';

export interface ImageProcessResult {
  processed: boolean;
  skippedReason?: string;
  mediaAssetId: number;
  mimeType: string;
}

/**
 * Post-upload image processing worker (feature-gated while native `sharp` is deferred).
 * Strictly validates payloads and raster MIME types so malformed jobs are
 * caught in BullMQ's failed DLQ, and cleanly reports `sharp_deferred` until
 * `IMAGE_PROCESSING_ENABLED=true` + native image library are approved.
 */
@Processor(QUEUE_NAMES.IMAGE_PROCESSING, { concurrency: 2 })
export class ImageProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(ImageProcessingProcessor.name);

  async process(job: Job<ImageProcessingJobPayload>): Promise<ImageProcessResult> {
    const { mediaAssetId, ownerType, ownerId, mimeType } =
      job.data ?? ({} as ImageProcessingJobPayload);

    if (!Number.isInteger(mediaAssetId) || mediaAssetId <= 0) {
      throw new Error(`Invalid image job ${job.id}: mediaAssetId must be a positive integer`);
    }
    if (!ownerType?.trim() || !Number.isInteger(ownerId) || ownerId <= 0) {
      throw new Error(`Invalid image job ${job.id}: valid ownerType and ownerId are required`);
    }
    if (!mimeType || !mimeType.toLowerCase().startsWith('image/')) {
      throw new Error(`Invalid image job ${job.id}: unsupported mimeType "${mimeType}"`);
    }

    if (process.env.IMAGE_PROCESSING_ENABLED !== 'true') {
      this.logger.debug(
        `Image job ${job.id} validated for MediaAsset #${mediaAssetId} (${mimeType}) — feature-gated (sharp deferred)`,
      );
      return { processed: false, skippedReason: 'sharp_deferred', mediaAssetId, mimeType };
    }

    this.logger.warn(
      `Image job ${job.id} for MediaAsset #${mediaAssetId}: IMAGE_PROCESSING_ENABLED=true but native sharp is not installed`,
    );
    return { processed: false, skippedReason: 'sharp_not_installed', mediaAssetId, mimeType };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ImageProcessingJobPayload> | undefined, err: Error): void {
    this.logger.warn(`Image processing job ${job?.id ?? 'unknown'} failed: ${err.message}`);
  }
}
