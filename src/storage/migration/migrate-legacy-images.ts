import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../../app.module';
import { StorageService } from '../storage.service';
import { MigrationFailure } from './migration-failure.entity';

/**
 * Legacy image migration script.
 *
 * Migrates rows with non-null image_data in product_images, category_images,
 * collections, and promo_banners to the StorageService (whatever provider
 * is currently active — DATABASE, MINIO, S3, etc.).
 *
 * Usage:
 *   npx ts-node src/storage/migration/migrate-legacy-images.ts [options]
 *
 * Options:
 *   --dry-run=true|false   Default: true. Must set --dry-run=false to write.
 *   --batch-size=N         Default: 100
 *   --table=<name>         Optional. Run only one table (product_images,
 *                          category_images, collections, promo_banners)
 *
 * Safety:
 *   - Rows with image_data IS NULL are skipped (already migrated)
 *   - image_data is only set to NULL AFTER upload + verify succeeds
 *   - Failures are logged and recorded in migration_failures table
 *   - Script is idempotent / safely re-runnable
 */

interface TableConfig {
  tableName: string;
  ownerType: string;
  /** Column that holds the image URL (set after migration) */
  imageUrlColumn: string;
  /** Column that holds the media_asset_id FK */
  mediaAssetIdColumn: string;
  /** Column that holds the mime type */
  mimeTypeColumn: string;
}

const TABLE_CONFIGS: TableConfig[] = [
  {
    tableName: 'product_images',
    ownerType: 'product',
    imageUrlColumn: 'image_url',
    mediaAssetIdColumn: 'media_asset_id',
    mimeTypeColumn: 'mime_type',
  },
  {
    tableName: 'category_images',
    ownerType: 'category',
    imageUrlColumn: 'image_url',
    mediaAssetIdColumn: 'media_asset_id',
    mimeTypeColumn: 'mime_type',
  },
  {
    tableName: 'collections',
    ownerType: 'collection',
    imageUrlColumn: 'image_url',
    mediaAssetIdColumn: 'media_asset_id',
    mimeTypeColumn: 'mime_type',
  },
  {
    tableName: 'promo_banners',
    ownerType: 'promo_banner',
    imageUrlColumn: 'image_url',
    mediaAssetIdColumn: 'media_asset_id',
    mimeTypeColumn: 'mime_type',
  },
];

function parseArgs(): { dryRun: boolean; batchSize: number; table: string | null } {
  const args = process.argv.slice(2);
  let dryRun = true;
  let batchSize = 100;
  let table: string | null = null;

  for (const arg of args) {
    if (arg.startsWith('--dry-run=')) {
      dryRun = arg.split('=')[1] !== 'false';
    } else if (arg.startsWith('--batch-size=')) {
      batchSize = parseInt(arg.split('=')[1], 10) || 100;
    } else if (arg.startsWith('--table=')) {
      table = arg.split('=')[1];
    }
  }

  return { dryRun, batchSize, table };
}

async function migrateTable(
  config: TableConfig,
  dataSource: DataSource,
  storageService: StorageService,
  failureRepo: Repository<MigrationFailure>,
  batchSize: number,
  dryRun: boolean,
  logger: Logger,
): Promise<{ migrated: number; failed: number; failedIds: number[] }> {
  let migrated = 0;
  let failed = 0;
  const failedIds: number[] = [];

  // Get total count for progress reporting
  const [{ count: totalToMigrate }] = await dataSource.query(
    `SELECT count(*) as count FROM ${config.tableName} WHERE image_data IS NOT NULL`,
  );
  const total = parseInt(totalToMigrate, 10);

  if (total === 0) {
    logger.log(`${config.tableName}: 0 rows to migrate — skipping`);
    return { migrated: 0, failed: 0, failedIds: [] };
  }

  logger.log(`${config.tableName}: ${total} rows to migrate`);

  let lastId = 0;
  let batchNum = 0;

  while (true) {
    // Fetch batch: only rows with non-null image_data, paginated by id
    const rows = await dataSource.query(
      `SELECT id, image_data, ${config.mimeTypeColumn} as mime_type
       FROM ${config.tableName}
       WHERE image_data IS NOT NULL AND id > $1
       ORDER BY id ASC
       LIMIT $2`,
      [lastId, batchSize],
    );

    if (rows.length === 0) break;
    batchNum++;

    for (const row of rows) {
      lastId = row.id;
      const buffer: Buffer = row.image_data;
      const mimeType: string = row.mime_type || 'image/jpeg';

      if (dryRun) {
        logger.log(
          `[DRY RUN] ${config.tableName}#${row.id}: would upload ${(buffer.length / 1024).toFixed(1)}KB (${mimeType}) as ${config.ownerType}/${row.id}`,
        );
        migrated++;
        continue;
      }

      try {
        // 1. Upload via StorageService (uses whatever provider is active)
        const mediaAsset = await storageService.upload(buffer, {
          ownerType: config.ownerType,
          ownerId: row.id,
          mimeType,
          originalFilename: undefined,
        });

        // 2. Verify: check the uploaded size matches
        if (mediaAsset.size !== buffer.length) {
          throw new Error(
            `Size mismatch: uploaded ${mediaAsset.size} bytes, expected ${buffer.length} bytes`,
          );
        }

        // 3. Update the row: set media_asset_id + image_url, then NULL image_data
        //    Done in a single UPDATE so it's atomic
        await dataSource.query(
          `UPDATE ${config.tableName}
           SET ${config.mediaAssetIdColumn} = $1,
               ${config.imageUrlColumn} = $2,
               image_data = NULL
           WHERE id = $3`,
          [mediaAsset.id, mediaAsset.url, row.id],
        );

        migrated++;
      } catch (err: any) {
        failed++;
        failedIds.push(row.id);
        logger.error(
          `${config.tableName}#${row.id}: FAILED — ${err.message}`,
        );

        // Record failure in migration_failures table
        try {
          const failure = failureRepo.create({
            source_table: config.tableName,
            source_row_id: row.id,
            error_message: err.message?.substring(0, 2000) || 'Unknown error',
          });
          await failureRepo.save(failure);
        } catch (logErr) {
          logger.error(`Failed to record failure for ${config.tableName}#${row.id}: ${logErr}`);
        }
      }
    }

    logger.log(
      `${config.tableName}: batch ${batchNum} — ${migrated}/${total} migrated, ${failed} failed`,
    );
  }

  return { migrated, failed, failedIds };
}

async function main() {
  const { dryRun, batchSize, table } = parseArgs();
  const logger = new Logger('MigrateLegacyImages');

  logger.log('='.repeat(60));
  logger.log(`Legacy Image Migration ${dryRun ? '(DRY RUN)' : '*** LIVE ***'}`);
  logger.log(`Batch size: ${batchSize}`);
  if (table) logger.log(`Table filter: ${table}`);
  logger.log('='.repeat(60));

  // Bootstrap NestJS app to get access to StorageService and DB
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const dataSource = app.get(DataSource);
  const storageService = app.get(StorageService);
  const failureRepo = dataSource.getRepository(MigrationFailure);

  // Filter tables if --table flag is set
  const configs = table
    ? TABLE_CONFIGS.filter((c) => c.tableName === table)
    : TABLE_CONFIGS;

  if (configs.length === 0) {
    logger.error(`Unknown table: ${table}. Valid: ${TABLE_CONFIGS.map(c => c.tableName).join(', ')}`);
    await app.close();
    process.exit(1);
  }

  const results: Record<string, { migrated: number; failed: number; failedIds: number[] }> = {};

  for (const config of configs) {
    results[config.tableName] = await migrateTable(
      config, dataSource, storageService, failureRepo,
      batchSize, dryRun, logger,
    );
  }

  // Final summary
  logger.log('');
  logger.log('='.repeat(60));
  logger.log('MIGRATION SUMMARY');
  logger.log('='.repeat(60));

  let totalMigrated = 0;
  let totalFailed = 0;

  for (const [tableName, result] of Object.entries(results)) {
    logger.log(
      `  ${tableName}: ${result.migrated} migrated, ${result.failed} failed` +
      (result.failedIds.length > 0 ? ` [ids: ${result.failedIds.join(', ')}]` : ''),
    );
    totalMigrated += result.migrated;
    totalFailed += result.failed;
  }

  logger.log(`  TOTAL: ${totalMigrated} migrated, ${totalFailed} failed`);
  if (dryRun) {
    logger.log('  ⚠️  DRY RUN — no data was modified. Use --dry-run=false to execute.');
  }
  logger.log('='.repeat(60));

  await app.close();
  process.exit(totalFailed > 0 ? 1 : 0);
}

main();
