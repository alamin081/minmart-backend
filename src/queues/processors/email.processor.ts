import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import type { Job } from 'bullmq';
import { EmailJobPayload, QUEUE_NAMES } from '../queues.constants';

@Processor(QUEUE_NAMES.EMAIL, { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly mailer: MailerService) {
    super();
  }

  async process(job: Job<EmailJobPayload>): Promise<void> {
    const { to, subject, html } = job.data;
    await this.mailer.sendMail({ to, subject, html });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmailJobPayload> | undefined, err: Error): void {
    this.logger.warn(
      `Email job ${job?.id ?? 'unknown'} (${job?.data?.kind ?? 'email'}) failed attempt ${job?.attemptsMade ?? 0}: ${err.message}`,
    );
  }
}
