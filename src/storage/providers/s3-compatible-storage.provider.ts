import { Logger, NotFoundException } from '@nestjs/common';
import { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  StorageProvider,
  UploadResult,
  ListOptions,
  ListResult,
} from '../interfaces/storage-provider.interface';

/**
 * Configuration required to construct an S3CompatibleStorageProvider.
 * Injected via constructor — never reads process.env directly.
 */
export interface S3ProviderConfig {
  providerName: string;
  /**
   * S3-compatible endpoint URL.
   * Optional for AWS S3 — omit to let the SDK resolve the correct regional
   * endpoint (e.g. s3.ap-south-1.amazonaws.com) from the `region` field.
   * Required for non-AWS providers (MinIO, R2, Spaces).
   */
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  /** Base public URL for generating non-signed URLs (e.g. CDN domain) */
  publicBaseUrl?: string;
}

/**
 * StorageProvider implementation for any S3-compatible object store:
 * AWS S3, MinIO, Cloudflare R2, DigitalOcean Spaces, etc.
 *
 * All config is injected via constructor — no process.env reads inside.
 */
export class S3CompatibleStorageProvider implements StorageProvider {
  readonly providerName: string;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl?: string;
  private readonly logger = new Logger(S3CompatibleStorageProvider.name);

  constructor(private readonly config: S3ProviderConfig) {
    this.providerName = config.providerName;
    this.bucket = config.bucket;
    this.publicBaseUrl = config.publicBaseUrl;

    this.client = new S3Client({
      // Only pass endpoint when explicitly provided — omitting it lets the
      // AWS SDK resolve the correct regional endpoint from the region field.
      // Passing the legacy 'https://s3.amazonaws.com' with a non-us-east-1
      // region causes SigV4 authorization header region mismatch.
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: config.forcePathStyle ?? false,
    });
  }

  async upload(key: string, data: Buffer, mimeType: string): Promise<UploadResult> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: mimeType,
      }),
    );

    this.logger.log(`Uploaded to ${this.providerName}: ${key} (${(data.length / 1024).toFixed(0)}KB)`);

    return {
      key,
      url: this.generateUrl(key),
      mimeType,
      size: data.length,
      provider: this.providerName,
    };
  }

  async download(key: string): Promise<Readable> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );

    if (!response.Body) {
      // An HttpException, so the client gets a 404 rather than the
      // generic 500 that every plain Error has produced since S0.1.
      throw new NotFoundException(`Empty response body for key: ${key}`);
    }

    // AWS SDK v3 returns a web ReadableStream in Node — cast to Node Readable
    return response.Body as unknown as Readable;
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    this.logger.log(`Deleted from ${this.providerName}: ${key}`);
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return true;
    } catch (error: any) {
      if (error?.name === 'NotFound' || error?.$metadata?.httpStatusCode === 404) {
        return false;
      }
      throw error;
    }
  }

  generateUrl(key: string): string {
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl.replace(/\/$/, '')}/${key}`;
    }

    // When no explicit endpoint is configured (e.g. AWS S3),
    // construct the canonical virtual-hosted URL from the region.
    if (!this.config.endpoint) {
      return `https://${this.bucket}.s3.${this.config.region}.amazonaws.com/${key}`;
    }

    // Construct from explicit endpoint + bucket
    const endpoint = this.config.endpoint.replace(/\/$/, '');
    if (this.config.forcePathStyle) {
      return `${endpoint}/${this.bucket}/${key}`;
    }
    // Virtual-hosted style
    const url = new URL(endpoint);
    return `${url.protocol}//${this.bucket}.${url.host}/${key}`;
  }

  async generateSignedUrl(key: string, expiresIn = 3600): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }

  async list(options?: ListOptions): Promise<ListResult> {
    const response = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: options?.prefix,
        MaxKeys: options?.maxResults ?? 100,
        ContinuationToken: options?.continuationToken,
      }),
    );

    const entries = (response.Contents ?? []).map((obj) => ({
      key: obj.Key!,
      size: obj.Size ?? 0,
      lastModified: obj.LastModified,
    }));

    return {
      entries,
      isTruncated: response.IsTruncated ?? false,
      nextContinuationToken: response.NextContinuationToken,
    };
  }
}
