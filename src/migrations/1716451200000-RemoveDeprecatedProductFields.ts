import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Remove Deprecated Product-Level Fields, Add default_variant_id
 *
 * This migration:
 * 1. Adds default_variant_id FK to products
 * 2. Populates it from existing variants (first is_default=true, or first by sort_order)
 * 3. Creates index on default_variant_id
 * 4. Backs up deprecated data into a temp table (safety net)
 * 5. Drops deprecated columns: price, discount_price, sku, weight, cost_price
 */
export class RemoveDeprecatedProductFields1716451200000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Remove deprecated product-level fields...\n');

    // ── Step 1: Back up current data (safety net) ──
    console.log('📦 Step 1: Backing up deprecated field data...');
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS _backup_product_prices AS
      SELECT id, price, discount_price, sku, weight, cost_price
      FROM products
    `);
    const backupCount = await queryRunner.query(`SELECT COUNT(*) as count FROM _backup_product_prices`);
    console.log(`   ✅ Backed up ${backupCount[0].count} product rows\n`);

    // ── Step 2: Add default_variant_id column ──
    console.log('📋 Step 2: Adding default_variant_id column...');
    await queryRunner.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS default_variant_id int
    `);

    // ── Step 3: Populate default_variant_id ──
    console.log('📋 Step 3: Populating default_variant_id from existing variants...');

    // First try: set from the variant marked as is_default=true
    await queryRunner.query(`
      UPDATE products p
      SET default_variant_id = (
        SELECT v.id FROM product_variants v
        WHERE v.product_id = p.id AND v.is_default = true
        LIMIT 1
      )
      WHERE p.deleted_at IS NULL
    `);

    // Second pass: for any product still without default_variant_id, pick first variant by sort_order
    await queryRunner.query(`
      UPDATE products p
      SET default_variant_id = (
        SELECT v.id FROM product_variants v
        WHERE v.product_id = p.id
        ORDER BY v.sort_order ASC, v.id ASC
        LIMIT 1
      )
      WHERE p.default_variant_id IS NULL
        AND p.deleted_at IS NULL
    `);

    const populated = await queryRunner.query(`
      SELECT COUNT(*) as count FROM products
      WHERE default_variant_id IS NOT NULL AND deleted_at IS NULL
    `);
    const orphans = await queryRunner.query(`
      SELECT COUNT(*) as count FROM products
      WHERE default_variant_id IS NULL AND deleted_at IS NULL
    `);
    console.log(`   ✅ ${populated[0].count} products have default_variant_id set`);
    console.log(`   ⚠️  ${orphans[0].count} products have NO variants (orphans)\n`);

    // ── Step 4: Add FK constraint and index ──
    console.log('📋 Step 4: Adding FK constraint and index...');
    await queryRunner.query(`
      ALTER TABLE products
        ADD CONSTRAINT fk_products_default_variant
        FOREIGN KEY (default_variant_id)
        REFERENCES product_variants(id)
        ON DELETE SET NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_products_default_variant_id
      ON products(default_variant_id)
      WHERE default_variant_id IS NOT NULL
    `);
    console.log('   ✅ FK constraint and index created\n');

    // ── Step 5: Drop unique constraint on products.sku ──
    console.log('📋 Step 5: Dropping unique constraint on products.sku...');
    try {
      // Find and drop the unique constraint/index on sku
      const skuConstraints = await queryRunner.query(`
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE rel.relname = 'products'
          AND con.contype = 'u'
          AND EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = rel.oid
              AND a.attnum = ANY(con.conkey)
              AND a.attname = 'sku'
          )
      `);
      for (const constraint of skuConstraints) {
        await queryRunner.query(`ALTER TABLE products DROP CONSTRAINT IF EXISTS "${constraint.conname}"`);
        console.log(`   Dropped constraint: ${constraint.conname}`);
      }
    } catch (err) {
      console.log(`   ⚠️  SKU constraint drop skipped: ${err.message}`);
    }

    // ── Step 6: Drop deprecated columns ──
    console.log('\n📋 Step 6: Dropping deprecated columns...');
    await queryRunner.query(`
      ALTER TABLE products
        DROP COLUMN IF EXISTS price,
        DROP COLUMN IF EXISTS discount_price,
        DROP COLUMN IF EXISTS sku,
        DROP COLUMN IF EXISTS weight,
        DROP COLUMN IF EXISTS cost_price
    `);
    console.log('   ✅ Dropped: price, discount_price, sku, weight, cost_price\n');

    console.log('═══════════════════════════════════════════════════════');
    console.log('✅ Migration complete!');
    console.log('   - default_variant_id FK added to products');
    console.log('   - Deprecated columns removed');
    console.log('   - Backup available in _backup_product_prices table');
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Re-adding deprecated product-level fields...\n');

    // 1. Drop FK constraint and index
    await queryRunner.query(`
      ALTER TABLE products
        DROP CONSTRAINT IF EXISTS fk_products_default_variant
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_products_default_variant_id
    `);

    // 2. Re-add deprecated columns
    await queryRunner.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS price decimal(10,2),
        ADD COLUMN IF NOT EXISTS discount_price decimal(10,2),
        ADD COLUMN IF NOT EXISTS sku varchar(100),
        ADD COLUMN IF NOT EXISTS weight decimal(8,2),
        ADD COLUMN IF NOT EXISTS cost_price decimal(10,2)
    `);

    // 3. Restore data from backup table (if exists)
    try {
      await queryRunner.query(`
        UPDATE products p
        SET
          price = b.price,
          discount_price = b.discount_price,
          sku = b.sku,
          weight = b.weight,
          cost_price = b.cost_price
        FROM _backup_product_prices b
        WHERE p.id = b.id
      `);
      console.log('   ✅ Restored data from backup table');
    } catch {
      // If backup table doesn't exist, populate from default variant
      console.log('   ⚠️  No backup table found, populating from default variant...');
      await queryRunner.query(`
        UPDATE products p
        SET
          price = v.price,
          discount_price = v.discount_price,
          sku = v.sku,
          weight = v.weight,
          cost_price = v.cost_price
        FROM product_variants v
        WHERE v.id = p.default_variant_id
      `);
    }

    // 4. Re-add unique constraint on sku
    try {
      await queryRunner.query(`
        ALTER TABLE products
          ADD CONSTRAINT UQ_products_sku UNIQUE (sku)
      `);
    } catch (err) {
      console.log(`   ⚠️  Could not re-add SKU unique constraint: ${err.message}`);
    }

    // 5. Drop default_variant_id column
    await queryRunner.query(`
      ALTER TABLE products
        DROP COLUMN IF EXISTS default_variant_id
    `);

    console.log('✅ Rollback complete: deprecated columns restored\n');
  }
}
