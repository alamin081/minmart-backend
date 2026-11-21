import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ImageProcessingJobPayload, QUEUE_NAMES } from '../queues.constants';

/**
 * Post-upload image processing worker scaffold.
 * Native `sharp` dependency is deferred by owner decision; this worker
 * validates job payloads and is ready to generate WebP/thumbnails once enabled.
 */
@Processor(QUEUE_NAMES.IMAGE_PROCESSING, { concurrency: 2 })
export class ImageProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(ImageProcessingProcessor.name);

  async process(job: Job<ImageProcessingJobPayload>): Promise<{ processed: boolean; skippedReason: string }> {
    this.logger.debug(
      `Image job ${job.id} received for MediaAsset #${job.data.mediaAssetId} (${job.data.mimeType}) — sharp deferred`,
    );
    return { processed: false, skippedReason: 'sharp_deferred' };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ImageProcessingJobPayload> | undefined, err: Error): void {
    this.logger.warn(`Image processing job ${job?.id ?? 'unknown'} failed: ${err.message}`);
  }
}
