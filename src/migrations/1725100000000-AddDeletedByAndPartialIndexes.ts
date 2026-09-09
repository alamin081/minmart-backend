import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDeletedByAndPartialIndexes1725100000000 implements MigrationInterface {
  name = 'AddDeletedByAndPartialIndexes1725100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Add deleted_by columns (promo_banners already has it) ─────
    await queryRunner.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "deleted_by" integer NULL`);
    await queryRunner.query(`ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "deleted_by" integer NULL`);
    await queryRunner.query(`ALTER TABLE "coupons" ADD COLUMN IF NOT EXISTS "deleted_by" integer NULL`);

    // ── Partial indexes for soft-deleted rows (speeds up Trash queries) ──
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_products_deleted_at" ON "products"("deleted_at") WHERE "deleted_at" IS NOT NULL`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_categories_deleted_at" ON "categories"("deleted_at") WHERE "deleted_at" IS NOT NULL`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_coupons_deleted_at" ON "coupons"("deleted_at") WHERE "deleted_at" IS NOT NULL`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_promo_banners_deleted_at" ON "promo_banners"("deleted_at") WHERE "deleted_at" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // ── Drop partial indexes ────────────────────────────────────
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_promo_banners_deleted_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_coupons_deleted_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_categories_deleted_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_products_deleted_at"`);

    // ── Drop deleted_by columns (promo_banners keeps its own) ──
    await queryRunner.query(`ALTER TABLE "coupons" DROP COLUMN IF EXISTS "deleted_by"`);
    await queryRunner.query(`ALTER TABLE "categories" DROP COLUMN IF EXISTS "deleted_by"`);
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "deleted_by"`);
  }
}
