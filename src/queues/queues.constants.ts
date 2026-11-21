import type { JobsOptions } from 'bullmq';

export const QUEUE_NAMES = {
  EMAIL: 'email-queue',
  NOTIFICATION: 'notification-queue',
  SEARCH_LOG: 'search-log-queue',
  PUSH_NOTIFICATION: 'push-notification-queue',
  IMAGE_PROCESSING: 'image-processing-queue',
} as const;

export const BULLMQ_PREFIX = 'mm:bull';

/**
 * Shared production job policy:
 * - 3 attempts with exponential backoff (2s → 4s → 8s)
 * - Bounded completed retention (500 jobs / 1h) so Redis A memory stays flat
 * - Failed DLQ retention (200 jobs / 24h) for post-mortem inspection
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2_000,
  },
  removeOnComplete: {
    count: 500,
    age: 3_600,
  },
  removeOnFail: {
    count: 200,
    age: 86_400,
  },
};

export interface EmailJobPayload {
  to: string;
  subject: string;
  html: string;
  kind?: string;
}

export interface NotificationJobPayload {
  userId: number;
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface SearchLogJobPayload {
  query: string;
  normalizedQuery: string;
  resultCount: number;
  userId?: number;
  filters?: {
    categoryId?: number;
    brandId?: number;
    tags?: string[];
    minPrice?: number;
    maxPrice?: number;
  };
  executionTimeMs: number;
}

export interface PushNotificationJobPayload {
  userId: number;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channel?: 'order' | 'delivery' | 'promo' | 'security';
}

export interface ImageProcessingJobPayload {
  mediaAssetId: number;
  ownerType: string;
  ownerId: number;
  mimeType: string;
}
