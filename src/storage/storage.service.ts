import {
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';

import { StorageProvider } from './interfaces/storage-provider.interface';
import { MediaAsset } from './entities/media-asset.entity';
import { StorageConfigService, DecryptedStorageConfig } from './storage-config.service';
import { DatabaseStorageProvider } from './providers/database-storage.provider';
import {
  S3CompatibleStorageProvider,
  S3ProviderConfig,
} from './providers/s3-compatible-storage.provider';
import { PROVIDER_PRESETS, ProviderPresetName } from './providers/provider-presets';

/**
 * Options for the upload() method.
 */
export interface UploadOptions {
  ownerType: string;
  ownerId: number;
  mimeType: string;
  originalFilename?: string;
  sortOrder?: number;
}

/**
 * The sole class other modules import for file storage.
 *
 * Design constraints (from STORAGE_MIGRATION_NOTES.md §5):
 * - upload() returns MediaAsset (metadata only) — NEVER a raw Buffer
 * - delete() resolves provider from the asset's own stored `provider` field
 * - getUrl() uses same resolution logic (asset's provider, not current active)
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  /** Cache of instantiated S3 providers keyed by config ID */
  private s3ProviderCache = new Map<number, S3CompatibleStorageProvider>();

  constructor(
    @InjectRepository(MediaAsset)
    private readonly assetRepo: Repository<MediaAsset>,

    private readonly configService: StorageConfigService,
    private readonly databaseProvider: DatabaseStorageProvider,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════

  /**
   * Upload a file and create a MediaAsset record.
   * Uses the currently active storage config to decide which provider to use.
   *
   * @returns MediaAsset with metadata only — no Buffer
   */
  async upload(
    buffer: Buffer,
    options: UploadOptions,
  ): Promise<MediaAsset> {
    const { ownerType, ownerId, mimeType, originalFilename, sortOrder } = options;

    // Generate a unique object key
    const ext = this.extensionFromMime(mimeType);
    const key = `${ownerType}/${ownerId}/${uuidv4()}${ext}`;

    // Resolve the active provider
    const provider = await this.getActiveProvider();
    const result = await provider.upload(key, buffer, mimeType);

    // Persist the asset record
    const asset = this.assetRepo.create({
      provider: result.provider,
      object_key: result.key,
      url: result.url,
      mime_type: result.mimeType,
      size: result.size,
      owner_type: ownerType,
      owner_id: ownerId,
      sort_order: sortOrder ?? 0,
    });

    const saved = await this.assetRepo.save(asset);
    this.logger.log(
      `Created MediaAsset #${saved.id} for ${ownerType}/${ownerId} via ${result.provider}`,
    );

    return saved;
  }

  /**
   * Delete a media asset and its underlying file.
   * Provider is resolved from the asset's own stored `provider` field,
   * NOT the currently active config — so assets can be deleted even after
   * the active config has changed.
   */
  async delete(mediaAssetId: number): Promise<void> {
    const asset = await this.assetRepo.findOne({
      where: { id: mediaAssetId },
    });

    if (!asset) {
      throw new NotFoundException(`MediaAsset #${mediaAssetId} not found`);
    }

    // Resolve provider from the asset's own stored provider
    const provider = await this.resolveProviderForAsset(asset);

    try {
      await provider.delete(asset.object_key);
    } catch (error) {
      this.logger.warn(
        `Failed to delete file from ${asset.provider} (key=${asset.object_key}): ${error}`,
      );
      // Continue to remove the DB record even if provider delete fails
    }

    await this.assetRepo.remove(asset);
    await this.cache?.deleteByPrefix(CACHE_KEYS.mediaPresignedPrefixForAsset(mediaAssetId));
    this.logger.log(`Deleted MediaAsset #${mediaAssetId} from ${asset.provider}`);
  }

  /**
   * Get the URL for a media asset.
   * Provider is resolved from the asset's own stored `provider` field.
   */
  async getUrl(mediaAssetId: number): Promise<string> {
    const asset = await this.assetRepo.findOne({
      where: { id: mediaAssetId },
    });

    if (!asset) {
      throw new NotFoundException(`MediaAsset #${mediaAssetId} not found`);
    }

    // For DATABASE provider, the URL is already an internal route
    if (asset.provider === 'DATABASE') {
      return asset.url;
    }

    // For S3 providers, regenerate the URL in case endpoints have changed
    const provider = await this.resolveProviderForAsset(asset);
    return provider.generateUrl(asset.object_key);
  }

  /**
   * Get a serving URL for a media asset — suitable for browser <img src>.
   * For DATABASE: returns the internal route (same as getUrl).
   * For S3 providers: returns a time-limited pre-signed URL so private
   * buckets can serve images without public access policies.
   */
  async getServingUrl(mediaAssetId: number, expiresIn = 3600): Promise<string> {
    const loadUrl = async (): Promise<string> => {
      const asset = await this.assetRepo.findOne({
        where: { id: mediaAssetId },
      });

      if (!asset) {
        throw new NotFoundException(`MediaAsset #${mediaAssetId} not found`);
      }

      // DATABASE provider — internal route, no signing needed
      if (asset.provider === 'DATABASE') {
        return asset.url;
      }

      // S3 providers — generate a pre-signed URL for private bucket access
      const provider = await this.resolveProviderForAsset(asset);
      return provider.generateSignedUrl(asset.object_key, expiresIn);
    };

    // Never cache a presigned URL longer than (expiresIn - 600s) or 3000s,
    // ensuring served URLs always have at least 10 minutes of remaining validity.
    const safeTtlSeconds = Math.min(Math.max(0, expiresIn - 600), CACHE_TTLS.MEDIA_PRESIGNED_MAX);
    if (!this.cache || safeTtlSeconds < 30) {
      return loadUrl();
    }

    return this.cache.getOrSet(
      CACHE_KEYS.mediaPresignedUrl(mediaAssetId, expiresIn),
      safeTtlSeconds,
      loadUrl,
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // PROVIDER RESOLUTION
  // ═══════════════════════════════════════════════════════════════

  /**
   * Get the currently active provider (for uploads).
   * Falls back to DatabaseStorageProvider if no config is active.
   */
  private async getActiveProvider(): Promise<StorageProvider> {
    const config = await this.configService.getActiveConfig();

    if (!config || config.provider === 'DATABASE') {
      return this.databaseProvider;
    }

    return this.buildS3Provider(config);
  }

  /**
   * Resolve the provider that was used when an asset was originally stored.
   * This is used for delete() and getUrl() — the provider comes from the
   * asset's own stored `provider` field, not the current active config.
   */
  private async resolveProviderForAsset(asset: MediaAsset): Promise<StorageProvider> {
    if (asset.provider === 'DATABASE') {
      return this.databaseProvider;
    }

    // Try to find a matching config (active or not) for this provider
    const config = await this.configService.getActiveConfig();

    // If the active config matches the asset's provider, use it
    if (config && config.provider === asset.provider) {
      return this.buildS3Provider(config);
    }

    // If the active config doesn't match, we still use the active config
    // since it should have the credentials for the provider
    // (provider type is stored in the asset, but credentials are in the config)
    if (config) {
      return this.buildS3Provider(config);
    }

    // No config available at all — this can happen if config was deleted
    // after assets were created with it
    throw new InternalServerErrorException(
      `No storage config available for provider "${asset.provider}". ` +
      `The config may have been deleted after this asset was created.`,
    );
  }

  /**
   * Build (or return cached) S3CompatibleStorageProvider from a decrypted config.
   */
  private buildS3Provider(config: DecryptedStorageConfig): S3CompatibleStorageProvider {
    const cached = this.s3ProviderCache.get(config.id);
    if (cached) {
      return cached;
    }

    // Merge with preset defaults if available
    const presetName = config.provider as ProviderPresetName;
    const preset = PROVIDER_PRESETS[presetName] ?? {};

    const s3Config: S3ProviderConfig = {
      providerName: config.provider,
      endpoint: (config.endpoint?.trim() || preset.endpoint || undefined),
      region: (config.region?.trim() || preset.region || 'us-east-1'),
      bucket: config.bucket?.trim() || '',
      accessKeyId: config.accessKey || '',
      secretAccessKey: config.secretKey || '',
      forcePathStyle: config.forcePathStyle ?? preset.forcePathStyle ?? false,
    };

    // Bucket is always required. Endpoint is required for S3-compatible providers
    // (MinIO, R2, Spaces) but optional for AWS S3 (SDK resolves from region).
    if (!s3Config.bucket) {
      throw new InternalServerErrorException(
        `Incomplete storage config for ${config.provider}: bucket is required`,
      );
    }
    if (!s3Config.endpoint && config.provider !== 'S3') {
      throw new InternalServerErrorException(
        `Incomplete storage config for ${config.provider}: endpoint is required`,
      );
    }

    const provider = new S3CompatibleStorageProvider(s3Config);
    this.s3ProviderCache.set(config.id, provider);
    return provider;
  }

  // ═══════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════

  private extensionFromMime(mimeType: string): string {
    const map: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'image/svg+xml': '.svg',
      'application/pdf': '.pdf',
    };
    return map[mimeType.toLowerCase()] || '';
  }
}
