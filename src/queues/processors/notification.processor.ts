import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Job } from 'bullmq';
import { Notification } from '../../notifications/entities/notification.entity';
import { NotificationJobPayload, QUEUE_NAMES } from '../queues.constants';

@Processor(QUEUE_NAMES.NOTIFICATION, { concurrency: 10 })
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
  ) {
    super();
  }

  async process(job: Job<NotificationJobPayload>): Promise<void> {
    const { userId, type, title, message, data } = job.data;
    const entity = this.notificationRepo.create({
      user: { id: userId } as never,
      type,
      title,
      message,
      data,
    });
    await this.notificationRepo.save(entity);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<NotificationJobPayload> | undefined, err: Error): void {
    this.logger.warn(
      `Notification job ${job?.id ?? 'unknown'} failed attempt ${job?.attemptsMade ?? 0}: ${err.message}`,
    );
  }
}
