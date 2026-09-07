import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { StorageConfig } from './entities/storage-config.entity';
import { encrypt } from './utils/encryption.util';
import { CreateStorageConfigDto } from './dto/create-storage-config.dto';
import { DatabaseStorageProvider } from './providers/database-storage.provider';
import {
  S3CompatibleStorageProvider,
  S3ProviderConfig,
} from './providers/s3-compatible-storage.provider';
import { StorageConfigService } from './storage-config.service';
import { decrypt } from './utils/encryption.util';
import { PROVIDER_PRESETS, ProviderPresetName } from './providers/provider-presets';

/**
 * Admin-facing service for managing storage configurations.
 * Handles CRUD, connectivity testing, and activation with transactional safety.
 */
@Injectable()
export class StorageAdminService {
  private readonly logger = new Logger(StorageAdminService.name);

  constructor(
    @InjectRepository(StorageConfig)
    private readonly configRepo: Repository<StorageConfig>,

    @InjectDataSource()
    private readonly dataSource: DataSource,

    private readonly eventEmitter: EventEmitter2,
    private readonly configService: StorageConfigService,
    private readonly databaseProvider: DatabaseStorageProvider,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // LIST (with masked credentials)
  // ═══════════════════════════════════════════════════════════════

  async findAll(): Promise<any[]> {
    const configs = await this.configRepo.find({
      order: { created_at: 'DESC' },
    });

    return configs.map((c) => ({
      id: c.id,
      provider: c.provider,
      endpoint: c.endpoint,
      region: c.region,
      bucket: c.bucket,
      access_key: this.maskSecret(c.access_key),
      secret_key: this.maskSecret(c.secret_key),
      force_path_style: c.force_path_style,
      is_active: c.is_active,
      is_verified: c.is_verified,
      created_by: c.created_by,
      created_at: c.created_at,
      updated_at: c.updated_at,
    }));
  }

  // ═══════════════════════════════════════════════════════════════
  // CREATE
  // ═══════════════════════════════════════════════════════════════

  async create(dto: CreateStorageConfigDto, userId: number): Promise<any> {
    const config = this.configRepo.create({
      provider: dto.provider,
      endpoint: dto.endpoint?.trim() || null,
      region: dto.region?.trim() || null,
      bucket: dto.bucket?.trim() || null,
      access_key: dto.access_key ? encrypt(dto.access_key) : null,
      secret_key: dto.secret_key ? encrypt(dto.secret_key) : null,
      force_path_style: dto.force_path_style ?? false,
      is_active: false,
      is_verified: false,
      created_by: userId,
    });

    const saved = await this.configRepo.save(config);
    this.logger.log(`Storage config created: ${saved.provider} (id=${saved.id}) by user ${userId}`);

    return {
      id: saved.id,
      provider: saved.provider,
      endpoint: saved.endpoint,
      region: saved.region,
      bucket: saved.bucket,
      access_key: this.maskSecret(saved.access_key),
      secret_key: this.maskSecret(saved.secret_key),
      force_path_style: saved.force_path_style,
      is_active: saved.is_active,
      is_verified: saved.is_verified,
      created_by: saved.created_by,
      created_at: saved.created_at,
      updated_at: saved.updated_at,
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // TEST CONNECTIVITY
  // ═══════════════════════════════════════════════════════════════

  async testConnectivity(id: number): Promise<{ success: boolean; message: string }> {
    const config = await this.configRepo.findOne({ where: { id } });
    if (!config) throw new NotFoundException(`Storage config #${id} not found`);

    const testKey = `__connectivity_test_${Date.now()}`;

    try {
      const provider = this.buildProviderFromConfig(config);

      // 1. Upload a small test blob
      const testData = Buffer.from('MinMart storage connectivity test');
      await provider.upload(testKey, testData, 'text/plain');

      // 2. Verify it exists
      const exists = await provider.exists(testKey);
      if (!exists) {
        throw new Error('Upload succeeded but file not found via exists() check');
      }

      // 3. Clean up
      await provider.delete(testKey);

      // Mark as verified
      config.is_verified = true;
      await this.configRepo.save(config);

      this.logger.log(`Storage config #${id} (${config.provider}) connectivity test PASSED`);
      return { success: true, message: `${config.provider} connectivity verified successfully` };
    } catch (error: any) {
      // Mark as not verified
      config.is_verified = false;
      await this.configRepo.save(config);

      // Try to clean up the test blob on failure
      try {
        const provider = this.buildProviderFromConfig(config);
        await provider.delete(testKey);
      } catch {
        // Ignore cleanup errors
      }

      this.logger.warn(
        `Storage config #${id} (${config.provider}) connectivity test FAILED: ${error.message}`,
      );
      return {
        success: false,
        message: `Connectivity test failed: ${error.message}`,
      };
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // ACTIVATE (transactional — deactivate all others atomically)
  // ═══════════════════════════════════════════════════════════════

  async activate(id: number): Promise<any> {
    const config = await this.configRepo.findOne({ where: { id } });
    if (!config) throw new NotFoundException(`Storage config #${id} not found`);

    if (!config.is_verified) {
      throw new BadRequestException(
        'Cannot activate an unverified storage config. Run the connectivity test first.',
      );
    }

    // Transaction: deactivate all, activate this one
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Deactivate ALL configs
      await queryRunner.manager
        .createQueryBuilder()
        .update(StorageConfig)
        .set({ is_active: false })
        .execute();

      // Activate the target config
      await queryRunner.manager
        .createQueryBuilder()
        .update(StorageConfig)
        .set({ is_active: true })
        .where('id = :id', { id })
        .execute();

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Emit event so StorageConfigService invalidates its cache
    this.eventEmitter.emit('storage.config_changed', { configId: id });

    this.logger.log(`Storage config #${id} (${config.provider}) activated`);

    // Return the updated config
    const updated = await this.configRepo.findOne({ where: { id } });
    return {
      id: updated!.id,
      provider: updated!.provider,
      endpoint: updated!.endpoint,
      region: updated!.region,
      bucket: updated!.bucket,
      access_key: this.maskSecret(updated!.access_key),
      secret_key: this.maskSecret(updated!.secret_key),
      force_path_style: updated!.force_path_style,
      is_active: updated!.is_active,
      is_verified: updated!.is_verified,
      created_at: updated!.created_at,
      updated_at: updated!.updated_at,
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // DELETE
  // ═══════════════════════════════════════════════════════════════

  async remove(id: number): Promise<void> {
    const config = await this.configRepo.findOne({ where: { id } });
    if (!config) throw new NotFoundException(`Storage config #${id} not found`);

    if (config.is_active) {
      throw new BadRequestException(
        'Cannot delete an active storage config. Deactivate or switch to another config first.',
      );
    }

    await this.configRepo.remove(config);
    this.logger.log(`Storage config #${id} (${config.provider}) deleted`);
  }

  // ═══════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════

  private maskSecret(encrypted: string | null): string | null {
    if (!encrypted) return null;
    try {
      const decrypted = decrypt(encrypted);
      if (decrypted.length <= 8) return '****';
      return decrypted.slice(0, 4) + '****' + decrypted.slice(-4);
    } catch {
      return '****';
    }
  }

  private buildProviderFromConfig(config: StorageConfig) {
    if (config.provider === 'DATABASE') {
      return this.databaseProvider;
    }

    const presetName = config.provider as ProviderPresetName;
    const preset = PROVIDER_PRESETS[presetName] ?? {};

    const s3Config: S3ProviderConfig = {
      providerName: config.provider,
      endpoint: (config.endpoint?.trim() || preset.endpoint || undefined),
      region: (config.region?.trim() || preset.region || 'us-east-1'),
      bucket: config.bucket?.trim() || '',
      accessKeyId: config.access_key ? decrypt(config.access_key) : '',
      secretAccessKey: config.secret_key ? decrypt(config.secret_key) : '',
      forcePathStyle: config.force_path_style ?? preset.forcePathStyle ?? false,
    };

    return new S3CompatibleStorageProvider(s3Config);
  }
}
