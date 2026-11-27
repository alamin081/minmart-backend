import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Job } from 'bullmq';
import { SearchLog } from '../../search/entities/search-log.entity';
import { QUEUE_NAMES, SearchLogJobPayload } from '../queues.constants';

@Processor(QUEUE_NAMES.SEARCH_LOG, { concurrency: 10 })
export class SearchLogProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchLogProcessor.name);

  constructor(
    @InjectRepository(SearchLog)
    private readonly searchLogRepo: Repository<SearchLog>,
  ) {
    super();
  }

  async process(job: Job<SearchLogJobPayload>): Promise<void> {
    const log = new SearchLog();
    log.query = job.data.query;
    log.normalized_query = job.data.normalizedQuery;
    log.result_count = job.data.resultCount;
    log.user_id = job.data.userId || undefined;
    log.filters = job.data.filters;
    log.execution_time_ms = job.data.executionTimeMs || 0;
    await this.searchLogRepo.save(log);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<SearchLogJobPayload> | undefined, err: Error): void {
    this.logger.warn(`SearchLog job ${job?.id ?? 'unknown'} failed: ${err.message}`);
  }
}
