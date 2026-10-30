import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Readable } from 'stream';
import {
  StorageProvider,
  UploadResult,
  ListOptions,
  ListResult,
} from '../interfaces/storage-provider.interface';
import { StorageBlob } from '../entities/storage-blob.entity';

/**
 * StorageProvider implementation that stores binary data in the
 * `storage_blobs` PostgreSQL table (bytea column).
 *
 * Used as the default provider when no external object store is configured.
 */
@Injectable()
export class DatabaseStorageProvider implements StorageProvider {
  readonly providerName = 'DATABASE';
  private readonly logger = new Logger(DatabaseStorageProvider.name);

  constructor(
    @InjectRepository(StorageBlob)
    private readonly blobRepo: Repository<StorageBlob>,
  ) {}

  async upload(key: string, data: Buffer, mimeType: string): Promise<UploadResult> {
    // Upsert: if key already exists, overwrite
    let blob = await this.blobRepo.findOne({ where: { key } });

    if (blob) {
      blob.data = data;
      blob.mime_type = mimeType;
      blob.size = data.length;
    } else {
      blob = this.blobRepo.create({
        key,
        data,
        mime_type: mimeType,
        size: data.length,
      });
    }

    await this.blobRepo.save(blob);
    this.logger.log(`Stored blob in DB: ${key} (${(data.length / 1024).toFixed(0)}KB)`);

    return {
      key,
      url: this.generateUrl(key),
      mimeType,
      size: data.length,
      provider: this.providerName,
    };
  }

  async download(key: string): Promise<Readable> {
    const blob = await this.blobRepo.findOne({ where: { key } });
    if (!blob) {
      // An HttpException, so the client gets a 404 rather than the
      // generic 500 that every plain Error has produced since S0.1.
      throw new NotFoundException(`Blob not found: ${key}`);
    }
    return Readable.from(blob.data);
  }

  async delete(key: string): Promise<void> {
    const result = await this.blobRepo.delete({ key });
    if (result.affected) {
      this.logger.log(`Deleted blob from DB: ${key}`);
    }
  }

  async exists(key: string): Promise<boolean> {
    const count = await this.blobRepo.count({ where: { key } });
    return count > 0;
  }

  generateUrl(key: string): string {
    // Internal API route — includes the global prefix so the URL works
    // both as a redirect target and when prepended with the origin.
    return `/api/v1/storage/file/${encodeURIComponent(key)}`;
  }

  async generateSignedUrl(key: string, _expiresIn?: number): Promise<string> {
    // DB storage has no concept of signed URLs; return the internal URL
    return this.generateUrl(key);
  }

  async list(options?: ListOptions): Promise<ListResult> {
    const qb = this.blobRepo.createQueryBuilder('blob')
      .select(['blob.key', 'blob.size', 'blob.created_at'])
      .orderBy('blob.created_at', 'DESC');

    if (options?.prefix) {
      qb.where('blob.key LIKE :prefix', { prefix: `${options.prefix}%` });
    }

    const maxResults = options?.maxResults ?? 100;
    qb.take(maxResults + 1); // fetch one extra to detect truncation

    const blobs = await qb.getMany();
    const isTruncated = blobs.length > maxResults;
    const entries = (isTruncated ? blobs.slice(0, maxResults) : blobs).map((b) => ({
      key: b.key,
      size: b.size,
      lastModified: b.created_at,
    }));

    return {
      entries,
      isTruncated,
      nextContinuationToken: isTruncated ? entries[entries.length - 1].key : undefined,
    };
  }
}
