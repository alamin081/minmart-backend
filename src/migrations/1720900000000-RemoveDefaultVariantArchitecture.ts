import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Remove Default Variant Architecture
 *
 * Drops:
 * 1. products.default_variant_id column (FK, index, constraint)
 * 2. product_variants.is_default column
 *
 * New Architecture: Product is master info only, Variant is the sellable unit.
 * No default/primary/fallback variant concept exists anymore.
 */
export class RemoveDefaultVariantArchitecture1720900000000 implements MigrationInterface {
  name = 'RemoveDefaultVariantArchitecture1720900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Drop FK constraint on products.default_variant_id
    //    TypeORM auto-generates FK names like FK_<hash>, so we query for it
    const fkConstraints = await queryRunner.query(`
      SELECT constraint_name
      FROM information_schema.table_constraints
      WHERE table_name = 'products'
        AND constraint_type = 'FOREIGN KEY'
        AND constraint_name LIKE '%default_variant%'
    `);

    for (const fk of fkConstraints) {
      await queryRunner.query(
        `ALTER TABLE "products" DROP CONSTRAINT "${fk.constraint_name}"`,
      );
    }

    // Also try the TypeORM-generated FK name pattern
    const fkByColumn = await queryRunner.query(`
      SELECT tc.constraint_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
      WHERE tc.table_name = 'products'
        AND tc.constraint_type = 'FOREIGN KEY'
        AND kcu.column_name = 'default_variant_id'
    `);

    for (const fk of fkByColumn) {
      await queryRunner.query(
        `ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "${fk.constraint_name}"`,
      );
    }

    // 2. Drop index on products.default_variant_id
    const indexes = await queryRunner.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE tablename = 'products'
        AND indexdef LIKE '%default_variant_id%'
    `);

    for (const idx of indexes) {
      await queryRunner.query(`DROP INDEX IF EXISTS "${idx.indexname}"`);
    }

    // 3. Drop the column itself
    await queryRunner.query(
      `ALTER TABLE "products" DROP COLUMN IF EXISTS "default_variant_id"`,
    );

    // 4. Drop is_default column from product_variants
    await queryRunner.query(
      `ALTER TABLE "product_variants" DROP COLUMN IF EXISTS "is_default"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restore is_default column on product_variants
    await queryRunner.query(
      `ALTER TABLE "product_variants" ADD COLUMN "is_default" boolean NOT NULL DEFAULT false`,
    );

    // Restore default_variant_id column on products
    await queryRunner.query(
      `ALTER TABLE "products" ADD COLUMN "default_variant_id" integer`,
    );

    // Restore FK constraint
    await queryRunner.query(
      `ALTER TABLE "products" ADD CONSTRAINT "FK_products_default_variant"
       FOREIGN KEY ("default_variant_id") REFERENCES "product_variants"("id")
       ON DELETE SET NULL`,
    );

    // Restore index
    await queryRunner.query(
      `CREATE INDEX "IDX_products_default_variant_id" ON "products" ("default_variant_id")`,
    );

    // Populate default_variant_id from first variant by sort_order
    await queryRunner.query(`
      UPDATE products p
      SET default_variant_id = (
        SELECT v.id FROM product_variants v
        WHERE v.product_id = p.id
        ORDER BY v.sort_order ASC
        LIMIT 1
      )
      WHERE EXISTS (
        SELECT 1 FROM product_variants v WHERE v.product_id = p.id
      )
    `);
  }
}
