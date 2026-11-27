import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { StorageConfig } from './entities/storage-config.entity';
import { decrypt } from './utils/encryption.util';

/**
 * Decrypted storage config ready for use by StorageService.
 */
export interface DecryptedStorageConfig {
  id: number;
  provider: string;
  endpoint: string | null;
  region: string | null;
  bucket: string | null;
  accessKey: string | null;
  secretKey: string | null;
  forcePathStyle: boolean;
  isActive: boolean;
  isVerified: boolean;
}

/**
 * Built-in default config for DatabaseStorageProvider.
 * Defense-in-depth: used when storage_configs table is empty or has no active row.
 * The DatabaseStorageProvider doesn't need S3 credentials.
 */
export const DEFAULT_DATABASE_CONFIG: DecryptedStorageConfig = {
  id: 0,
  provider: 'DATABASE',
  endpoint: null,
  region: null,
  bucket: null,
  accessKey: null,
  secretKey: null,
  forcePathStyle: false,
  isActive: true,
  isVerified: true,
};

/**
 * Manages StorageConfig lookup with an in-memory cache.
 * Listens to 'storage.config_changed' events to invalidate the cache,
 * following the existing EventEmitter2 pattern used in orders/inventory/categories.
 */
@Injectable()
export class StorageConfigService {
  private readonly logger = new Logger(StorageConfigService.name);
  private cachedConfig: DecryptedStorageConfig | null = null;

  constructor(
    @InjectRepository(StorageConfig)
    private readonly configRepo: Repository<StorageConfig>,
  ) {}

  /**
   * Returns the currently active storage config with decrypted credentials.
   * Results are cached; call invalidateCache() or emit 'storage.config_changed' to refresh.
   *
   * If no active config exists in the DB, returns DEFAULT_DATABASE_CONFIG
   * (defense-in-depth fallback — in practice the seed should have created a row).
   */
  async getActiveConfig(): Promise<DecryptedStorageConfig> {
    if (this.cachedConfig) {
      return this.cachedConfig;
    }

    const config = await this.configRepo.findOne({
      where: { is_active: true },
    });

    if (!config) {
      this.logger.debug('No active storage config found — returning built-in DATABASE default');
      return DEFAULT_DATABASE_CONFIG;
    }

    const decrypted: DecryptedStorageConfig = {
      id: config.id,
      provider: config.provider,
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      accessKey: config.access_key ? decrypt(config.access_key) : null,
      secretKey: config.secret_key ? decrypt(config.secret_key) : null,
      forcePathStyle: config.force_path_style,
      isActive: config.is_active,
      isVerified: config.is_verified,
    };

    this.cachedConfig = decrypted;
    this.logger.log(`Loaded active storage config: ${config.provider} (id=${config.id})`);
    return decrypted;
  }

  /**
   * Clear the cached config. Next call to getActiveConfig() will re-query the DB.
   */
  invalidateCache(): void {
    this.cachedConfig = null;
    this.logger.log('Storage config cache invalidated');
  }

  /**
   * EventEmitter2 listener — matches the project's existing event pattern.
   * Also handles cross-instance invalidation relayed via Redis Pub/Sub.
   */
  @OnEvent('storage.config_changed')
  @OnEvent('storage.config_changed.remote')
  handleConfigChanged() {
    this.invalidateCache();
  }
}
