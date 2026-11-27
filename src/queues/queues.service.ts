import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { JobsOptions, Queue } from 'bullmq';
import {
  DEFAULT_JOB_OPTIONS,
  EmailJobPayload,
  ImageProcessingJobPayload,
  NotificationJobPayload,
  parseBullMqTimeoutMs,
  PushNotificationJobPayload,
  QUEUE_NAMES,
  QueueStatusSummary,
  SearchLogJobPayload,
} from './queues.constants';

export type QueueHealthState = 'ok' | 'disabled' | 'unavailable';

/**
 * Inspect whether a BullMQ Queue's underlying ioredis client is already known
 * to be disconnected. When disconnected, fast-fail immediately (<1ms) instead
 * of queueing commands in BullMQ's offline buffer while Redis A is down.
 *
 * Note: In unit tests with plain mock queues (no `client` property), or when
 * BullMQ exposes `client` as a Promise (not a live ioredis instance with a
 * string `status`), we fall through to the bounded-timeout wrapper.
 */
function isQueueKnownDisconnected(queue: Queue): boolean {
  const raw = queue as unknown as {
    _client?: { status?: unknown };
    client?: { status?: unknown };
    connection?: { _client?: { status?: unknown } };
  };
  const candidate = raw._client ?? raw.connection?._client ?? raw.client;
  if (candidate && typeof candidate === 'object' && typeof candidate.status === 'string') {
    return candidate.status !== 'ready';
  }
  return false;
}

/**
 * Race an async BullMQ operation against a strict wall-clock budget so an
 * offline Redis A connection NEVER hangs HTTP requests or `/health`.
 */
async function withBoundedTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`BullMQ ${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });

  // Prevent unhandled rejection if the timed-out BullMQ promise rejects later
  operation.catch(() => undefined);

  try {
    return await Promise.race([operation, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * BullMQ Producer Facade (backed by Redis A — `noeviction`, AOF).
 *
 * Every enqueue method is non-throwing, strictly time-bounded (default 350ms,
 * max 500ms), and returns `true` only when BullMQ accepted the job. When BullMQ
 * is disabled (`REDIS_ENABLED !== 'true'`) or Redis A is unreachable, methods
 * return `false` fast so callers cleanly fall back to inline execution without
 * failing or hanging user requests.
 */
@Injectable()
export class QueuesService {
  private readonly logger = new Logger(QueuesService.name);
  private readonly opTimeoutMs: number;

  constructor(
    @Optional() @InjectQueue(QUEUE_NAMES.EMAIL) private readonly emailQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.NOTIFICATION) private readonly notificationQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.SEARCH_LOG) private readonly searchLogQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.PUSH_NOTIFICATION) private readonly pushQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_NAMES.IMAGE_PROCESSING) private readonly imageQueue?: Queue,
  ) {
    this.opTimeoutMs = parseBullMqTimeoutMs(process.env.REDIS_BULLMQ_TIMEOUT_MS);
  }

  get enabled(): boolean {
    return Boolean(this.emailQueue);
  }

  get timeoutMs(): number {
    return this.opTimeoutMs;
  }

  async enqueueEmail(payload: EmailJobPayload): Promise<boolean> {
    const { jobId, ...data } = payload;
    return this.safeAdd(
      this.emailQueue,
      payload.kind || 'send-email',
      data,
      jobId ? { jobId } : undefined,
    );
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<boolean> {
    const { jobId, ...data } = payload;
    return this.safeAdd(
      this.notificationQueue,
      `notify:${payload.type}`,
      data,
      jobId ? { jobId } : undefined,
    );
  }

  async enqueueSearchLog(payload: SearchLogJobPayload): Promise<boolean> {
    const { jobId, ...data } = payload;
    return this.safeAdd(this.searchLogQueue, 'log-search', data, {
      attempts: 2,
      backoff: { type: 'exponential', delay: 1_000 },
      ...(jobId ? { jobId } : {}),
    });
  }

  async enqueuePushNotification(payload: PushNotificationJobPayload): Promise<boolean> {
    const { jobId, ...data } = payload;
    return this.safeAdd(
      this.pushQueue,
      payload.channel || 'push',
      data,
      jobId ? { jobId } : undefined,
    );
  }

  async enqueueImageProcessing(payload: ImageProcessingJobPayload): Promise<boolean> {
    const { jobId, ...data } = payload;
    return this.safeAdd(
      this.imageQueue,
      'process-image',
      data,
      jobId ? { jobId } : undefined,
    );
  }

  async checkHealth(): Promise<QueueHealthState> {
    if (!this.emailQueue) return 'disabled';
    if (isQueueKnownDisconnected(this.emailQueue)) {
      return 'unavailable';
    }
    try {
      await withBoundedTimeout(
        this.emailQueue.getJobCounts('waiting'),
        this.opTimeoutMs,
        'health-check',
      );
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }

  async getQueuesHealth(): Promise<QueueStatusSummary[]> {
    const entries: Array<[string, Queue | undefined]> = [
      [QUEUE_NAMES.EMAIL, this.emailQueue],
      [QUEUE_NAMES.NOTIFICATION, this.notificationQueue],
      [QUEUE_NAMES.SEARCH_LOG, this.searchLogQueue],
      [QUEUE_NAMES.PUSH_NOTIFICATION, this.pushQueue],
      [QUEUE_NAMES.IMAGE_PROCESSING, this.imageQueue],
    ];

    return Promise.all(
      entries.map(async ([name, queue]): Promise<QueueStatusSummary> => {
        if (!queue) return { name, state: 'disabled' };
        if (isQueueKnownDisconnected(queue)) return { name, state: 'unavailable' };
        try {
          const counts = await withBoundedTimeout(
            queue.getJobCounts('waiting', 'failed'),
            this.opTimeoutMs,
            `health:${name}`,
          );
          return {
            name,
            state: 'ok',
            waiting: counts.waiting ?? 0,
            failed: counts.failed ?? 0,
          };
        } catch {
          return { name, state: 'unavailable' };
        }
      }),
    );
  }

  private async safeAdd<T>(
    queue: Queue | undefined,
    jobName: string,
    payload: T,
    overrides?: Partial<JobsOptions>,
  ): Promise<boolean> {
    if (!queue) return false;
    if (isQueueKnownDisconnected(queue)) {
      this.logger.warn(
        `BullMQ client disconnected for "${queue.name}/${jobName}" — fast inline fallback`,
      );
      return false;
    }
    try {
      await withBoundedTimeout(
        queue.add(jobName, payload, { ...DEFAULT_JOB_OPTIONS, ...overrides }),
        this.opTimeoutMs,
        `enqueue:${queue.name}/${jobName}`,
      );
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
