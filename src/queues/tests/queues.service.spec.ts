import { QueuesService } from '../queues.service';
import { DEFAULT_JOB_OPTIONS } from '../queues.constants';
import { EmailProcessor } from '../processors/email.processor';
import { NotificationProcessor } from '../processors/notification.processor';
import { SearchLogProcessor } from '../processors/search-log.processor';
import { PushNotificationProcessor } from '../processors/push-notification.processor';
import { ImageProcessingProcessor } from '../processors/image-processing.processor';
import { EmailService } from '../../email/email.service';
import { isBullMqEnabledFromEnv } from '../queues.module';

describe('QueuesService & BullMQ Processors', () => {
  function createMockQueue(name: string) {
    return {
      name,
      add: jest.fn(async () => ({ id: 'job-1' })),
      getJobCounts: jest.fn(async () => ({ waiting: 0 })),
    };
  }

  it('enables BullMQ only when REDIS_ENABLED=true and REDIS_BULLMQ_ENABLED!=false', () => {
    expect(isBullMqEnabledFromEnv({ REDIS_ENABLED: 'true' })).toBe(true);
    expect(isBullMqEnabledFromEnv({ REDIS_ENABLED: 'false' })).toBe(false);
    expect(isBullMqEnabledFromEnv({ REDIS_ENABLED: 'true', REDIS_BULLMQ_ENABLED: 'false' })).toBe(false);
  });

  it('enqueues jobs with retry/backoff policy and reports healthy status', async () => {
    const emailQ = createMockQueue('email-queue');
    const notifQ = createMockQueue('notification-queue');
    const searchQ = createMockQueue('search-log-queue');
    const pushQ = createMockQueue('push-notification-queue');
    const imageQ = createMockQueue('image-processing-queue');

    const service = new QueuesService(
      emailQ as never,
      notifQ as never,
      searchQ as never,
      pushQ as never,
      imageQ as never,
    );

    expect(service.enabled).toBe(true);
    await expect(service.checkHealth()).resolves.toBe('ok');

    await expect(
      service.enqueueEmail({ to: 'a@b.com', subject: 'Hi', html: '<p>Hi</p>', kind: 'welcome' }),
    ).resolves.toBe(true);
    expect(emailQ.add).toHaveBeenCalledWith(
      'welcome',
      expect.objectContaining({ to: 'a@b.com' }),
      expect.objectContaining({
        attempts: DEFAULT_JOB_OPTIONS.attempts,
        backoff: DEFAULT_JOB_OPTIONS.backoff,
      }),
    );

    await expect(
      service.enqueueNotification({ userId: 1, type: 'order', title: 'Placed', message: 'OK' }),
    ).resolves.toBe(true);
    await expect(
      service.enqueueSearchLog({ query: 'rice', normalizedQuery: 'rice', resultCount: 5, executionTimeMs: 12 }),
    ).resolves.toBe(true);
    await expect(
      service.enqueuePushNotification({ userId: 1, title: 'Out for delivery', body: 'Soon' }),
    ).resolves.toBe(true);
    await expect(
      service.enqueueImageProcessing({ mediaAssetId: 10, ownerType: 'product', ownerId: 1, mimeType: 'image/jpeg' }),
    ).resolves.toBe(true);
  });

  it('returns false gracefully when disabled or when Redis enqueue fails, and EmailService falls back to SMTP', async () => {
    const disabled = new QueuesService();
    expect(disabled.enabled).toBe(false);
    await expect(disabled.checkHealth()).resolves.toBe('disabled');
    await expect(
      disabled.enqueueEmail({ to: 'a@b.com', subject: 'Hi', html: '<p>Hi</p>' }),
    ).resolves.toBe(false);

    const brokenEmailQ = {
      name: 'email-queue',
      add: jest.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
      getJobCounts: jest.fn(async () => {
        throw new Error('down');
      }),
    };
    const degraded = new QueuesService(brokenEmailQ as never);
    await expect(degraded.checkHealth()).resolves.toBe('unavailable');

    const mailer = { sendMail: jest.fn(async () => undefined) };
    const emailService = new EmailService(mailer as never, degraded);
    await emailService.sendWelcomeEmail('user@example.com', 'Alamin');
    expect(brokenEmailQ.add).toHaveBeenCalledTimes(1);
    expect(mailer.sendMail).toHaveBeenCalledTimes(1);
  });

  it('processors execute email, notification, search-log, push, and image jobs cleanly', async () => {
    const mailer = { sendMail: jest.fn(async () => undefined) };
    await new EmailProcessor(mailer as never).process({
      data: { to: 'u@test.com', subject: 'Sub', html: '<p>Body</p>' },
    } as never);
    expect(mailer.sendMail).toHaveBeenCalledWith({
      to: 'u@test.com',
      subject: 'Sub',
      html: '<p>Body</p>',
    });

    const notifRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    };
    await new NotificationProcessor(notifRepo as never).process({
      data: { userId: 7, type: 'order', title: 'T', message: 'M', data: { orderId: 1 } },
    } as never);
    expect(notifRepo.save).toHaveBeenCalledTimes(1);

    const searchRepo = { save: jest.fn(async (x) => x) };
    await new SearchLogProcessor(searchRepo as never).process({
      data: { query: 'Rice', normalizedQuery: 'rice', resultCount: 4, executionTimeMs: 9 },
    } as never);
    expect(searchRepo.save).toHaveBeenCalledTimes(1);

    await expect(
      new PushNotificationProcessor().process({
        id: 'p1',
        data: { userId: 7, title: 'Hi', body: 'Msg' },
      } as never),
    ).resolves.toEqual({
      delivered: false,
      skippedReason: 'provider_not_configured',
      channel: 'order',
      userId: 7,
    });

    await expect(
      new PushNotificationProcessor().process({
        id: 'p-bad',
        data: { userId: 0, title: '', body: '' },
      } as never),
    ).rejects.toThrow(/Invalid push job/);

    await expect(
      new ImageProcessingProcessor().process({
        id: 'i1',
        data: { mediaAssetId: 5, ownerType: 'product', ownerId: 1, mimeType: 'image/png' },
      } as never),
    ).resolves.toEqual({
      processed: false,
      skippedReason: 'sharp_deferred',
      mediaAssetId: 5,
      mimeType: 'image/png',
    });

    await expect(
      new ImageProcessingProcessor().process({
        id: 'i-bad',
        data: { mediaAssetId: 5, ownerType: 'product', ownerId: 1, mimeType: 'text/html' },
      } as never),
    ).rejects.toThrow(/unsupported mimeType/);
  });

  it('bounds hanging BullMQ enqueue and health-check within <=500ms on Redis A outage and falls back inline', async () => {
    const prevTimeout = process.env.REDIS_BULLMQ_TIMEOUT_MS;
    process.env.REDIS_BULLMQ_TIMEOUT_MS = '80';

    try {
      const neverResolvingQueue = {
        name: 'email-queue',
        add: jest.fn(() => new Promise(() => undefined)),
        getJobCounts: jest.fn(() => new Promise(() => undefined)),
      };
      const service = new QueuesService(neverResolvingQueue as never);

      const startEnqueue = Date.now();
      const enqueued = await service.enqueueEmail({
        to: 'user@example.com',
        subject: 'Outage test',
        html: '<p>Test</p>',
        jobId: 'email-outage-1',
      });
      const enqueueElapsed = Date.now() - startEnqueue;

      expect(enqueued).toBe(false);
      expect(enqueueElapsed).toBeLessThan(500);

      const startHealth = Date.now();
      const health = await service.checkHealth();
      const healthElapsed = Date.now() - startHealth;

      expect(health).toBe('unavailable');
      expect(healthElapsed).toBeLessThan(500);

      // Verify EmailService falls back to SMTP inline when queue times out
      const mailer = { sendMail: jest.fn(async () => undefined) };
      const emailService = new EmailService(mailer as never, service);
      await emailService.sendWelcomeEmail('user@example.com', 'Alamin');
      expect(mailer.sendMail).toHaveBeenCalledTimes(1);
    } finally {
      if (prevTimeout === undefined) {
        delete process.env.REDIS_BULLMQ_TIMEOUT_MS;
      } else {
        process.env.REDIS_BULLMQ_TIMEOUT_MS = prevTimeout;
      }
    }
  });

  it('fast-fails immediately (<50ms) when BullMQ underlying ioredis client status is not ready', async () => {
    const disconnectedQueue = {
      name: 'email-queue',
      _client: { status: 'reconnecting' },
      add: jest.fn(async () => ({ id: 'should-not-run' })),
      getJobCounts: jest.fn(async () => ({ waiting: 0 })),
    };

    const service = new QueuesService(disconnectedQueue as never);
    const started = Date.now();
    const ok = await service.enqueueEmail({
      to: 'fast@example.com',
      subject: 'Fast fail',
      html: '<p>Fast</p>',
    });
    const health = await service.checkHealth();
    const elapsed = Date.now() - started;

    expect(ok).toBe(false);
    expect(health).toBe('unavailable');
    expect(elapsed).toBeLessThan(50);
    expect(disconnectedQueue.add).not.toHaveBeenCalled();
    expect(disconnectedQueue.getJobCounts).not.toHaveBeenCalled();
  });

  it('forwards optional jobId and reports per-queue summaries via getQueuesHealth()', async () => {
    const emailQ = createMockQueue('email-queue');
    emailQ.getJobCounts.mockResolvedValue({ waiting: 2, failed: 1 } as never);
    const service = new QueuesService(emailQ as never);

    await service.enqueueEmail({
      to: 'dedup@example.com',
      subject: 'Dedup',
      html: '<p>Dedup</p>',
      kind: 'order-confirm',
      jobId: 'order-confirm-42',
    });

    expect(emailQ.add).toHaveBeenCalledWith(
      'order-confirm',
      expect.not.objectContaining({ jobId: 'order-confirm-42' }),
      expect.objectContaining({ jobId: 'order-confirm-42' }),
    );

    const summaries = await service.getQueuesHealth();
    expect(summaries).toHaveLength(5);
    expect(summaries[0]).toEqual({
      name: 'email-queue',
      state: 'ok',
      waiting: 2,
      failed: 1,
    });
    expect(summaries[1]).toEqual({ name: 'notification-queue', state: 'disabled' });
  });
});
