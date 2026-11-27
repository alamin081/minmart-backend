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
 * Maximum time a BullMQ producer call (`queue.add`) or `/health` probe may wait
 * when Redis A is degraded/unreachable before failing open to inline fallback.
 * Target budget: <= 500 ms (default 350 ms).
 */
export const DEFAULT_BULLMQ_OP_TIMEOUT_MS = 350;
export const MIN_BULLMQ_OP_TIMEOUT_MS = 50;
export const MAX_BULLMQ_OP_TIMEOUT_MS = 500;

export function parseBullMqTimeoutMs(raw?: string | number): number {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_BULLMQ_OP_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_BULLMQ_OP_TIMEOUT_MS;
  }
  return Math.min(
    MAX_BULLMQ_OP_TIMEOUT_MS,
    Math.max(MIN_BULLMQ_OP_TIMEOUT_MS, Math.floor(parsed)),
  );
}

export interface QueueStatusSummary {
  name: string;
  state: 'ok' | 'disabled' | 'unavailable';
  waiting?: number;
  failed?: number;
}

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
  jobId?: string;
}

export interface NotificationJobPayload {
  userId: number;
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  jobId?: string;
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
  jobId?: string;
}

export interface PushNotificationJobPayload {
  userId: number;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channel?: 'order' | 'delivery' | 'promo' | 'security';
  jobId?: string;
}

export interface ImageProcessingJobPayload {
  mediaAssetId: number;
  ownerType: string;
  ownerId: number;
  mimeType: string;
  jobId?: string;
}
