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
    ).resolves.toEqual({ delivered: false, skippedReason: 'provider_not_configured' });

    await expect(
      new ImageProcessingProcessor().process({
        id: 'i1',
        data: { mediaAssetId: 5, ownerType: 'product', ownerId: 1, mimeType: 'image/png' },
      } as never),
    ).resolves.toEqual({ processed: false, skippedReason: 'sharp_deferred' });
  });
});
