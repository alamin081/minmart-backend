import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drop legacy image_data (bytea) columns from product_images,
 * category_images, collections, and promo_banners.
 *
 * PRECONDITION: All rows in these tables must have image_data = NULL
 * (i.e. migration to StorageService/MediaAsset must be complete).
 *
 * This migration is IRREVERSIBLE — the down() method recreates the
 * columns but the binary data is permanently lost.
 */
export class DropLegacyImageDataColumns1722800000000 implements MigrationInterface {
  name = 'DropLegacyImageDataColumns1722800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Safety check: abort if any rows still have non-null image_data
    for (const table of ['product_images', 'category_images', 'collections', 'promo_banners']) {
      const [{ count }] = await queryRunner.query(
        `SELECT count(*) as count FROM ${table} WHERE image_data IS NOT NULL`,
      );
      if (parseInt(count, 10) > 0) {
        throw new Error(
          `ABORT: ${table} still has ${count} rows with non-null image_data. ` +
          `Run the migration script (npm run migrate:storage -- --dry-run=false) first.`,
        );
      }
    }

    await queryRunner.query(`ALTER TABLE "product_images" DROP COLUMN IF EXISTS "image_data"`);
    await queryRunner.query(`ALTER TABLE "category_images" DROP COLUMN IF EXISTS "image_data"`);
    await queryRunner.query(`ALTER TABLE "collections" DROP COLUMN IF EXISTS "image_data"`);
    await queryRunner.query(`ALTER TABLE "promo_banners" DROP COLUMN IF EXISTS "image_data"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Recreate the columns (data is permanently lost)
    await queryRunner.query(`ALTER TABLE "product_images" ADD COLUMN "image_data" BYTEA`);
    await queryRunner.query(`ALTER TABLE "category_images" ADD COLUMN "image_data" BYTEA`);
    await queryRunner.query(`ALTER TABLE "collections" ADD COLUMN "image_data" BYTEA`);
    await queryRunner.query(`ALTER TABLE "promo_banners" ADD COLUMN "image_data" BYTEA`);
  }
}
