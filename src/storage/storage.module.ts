import { Module, OnModuleInit, Logger } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { StorageBlob } from './entities/storage-blob.entity';
import { MediaAsset } from './entities/media-asset.entity';
import { StorageConfig } from './entities/storage-config.entity';
import { MigrationFailure } from './migration/migration-failure.entity';

import { DatabaseStorageProvider } from './providers/database-storage.provider';
import { StorageConfigService } from './storage-config.service';
import { StorageService } from './storage.service';
import { StorageAdminService } from './storage-admin.service';

import { StorageAdminController } from './storage-admin.controller';
import { StorageController } from './storage.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([StorageBlob, MediaAsset, StorageConfig, MigrationFailure]),
  ],
  controllers: [StorageAdminController, StorageController],
  providers: [
    DatabaseStorageProvider,
    StorageConfigService,
    StorageService,
    StorageAdminService,
  ],
  exports: [StorageService, StorageConfigService],
})
export class StorageModule implements OnModuleInit {
  private readonly logger = new Logger(StorageModule.name);

  constructor(
    @InjectRepository(StorageConfig)
    private readonly configRepo: Repository<StorageConfig>,
  ) {}

  /**
   * Idempotent seed: inserts a default DATABASE StorageConfig row
   * ONLY IF the storage_configs table is currently empty.
   *
   * This makes the default visible in the Super Admin UI,
   * rather than being invisible in-memory-only magic.
   */
  async onModuleInit(): Promise<void> {
    const count = await this.configRepo.count();

    if (count === 0) {
      const defaultConfig = this.configRepo.create({
        provider: 'DATABASE',
        endpoint: null,
        region: null,
        bucket: null,
        access_key: null,
        secret_key: null,
        force_path_style: false,
        is_active: true,
        is_verified: true,
      });

      await this.configRepo.save(defaultConfig);
      this.logger.log(
        'Seeded default DATABASE storage config (storage_configs was empty)',
      );
    } else {
      this.logger.debug(
        `storage_configs has ${count} row(s) — skipping seed`,
      );
    }
  }
}
