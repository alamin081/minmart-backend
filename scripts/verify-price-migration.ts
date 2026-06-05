/**
 * Verify Price Migration — Post-migration integrity check
 *
 * Run: npx ts-node scripts/verify-price-migration.ts
 *
 * Checks:
 * 1. Every active product has a default_variant_id set
 * 2. Every default variant has a price > 0
 * 3. Reports orphan products (no variants at all)
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

dotenv.config();

async function verifyPriceMigration() {
  console.log('🔍 Starting Price Migration Verification...\n');

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    username: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || 'alamin',
    database: process.env.DB_DATABASE || 'MIN_MART',
    synchronize: false,
    logging: false,
  });

  await dataSource.initialize();

  try {
    // 1. Check products with default_variant_id
    const withDefault = await dataSource.query(`
      SELECT COUNT(*) as count FROM products
      WHERE default_variant_id IS NOT NULL AND deleted_at IS NULL
    `);
    const withoutDefault = await dataSource.query(`
      SELECT id, name FROM products
      WHERE default_variant_id IS NULL AND deleted_at IS NULL
    `);

    console.log('📊 DEFAULT VARIANT CHECK:');
    console.log(`   ✅ Products with default variant: ${withDefault[0].count}`);
    console.log(`   ⚠️  Products WITHOUT default variant: ${withoutDefault.length}`);

    if (withoutDefault.length > 0) {
      console.log('\n   Missing default_variant_id:');
      for (const p of withoutDefault.slice(0, 10)) {
        console.log(`     - Product #${p.id}: "${p.name}"`);
      }
      if (withoutDefault.length > 10) {
        console.log(`     ... and ${withoutDefault.length - 10} more`);
      }
    }

    // 2. Check orphan products (no variants at all)
    const orphans = await dataSource.query(`
      SELECT p.id, p.name FROM products p
      WHERE p.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM product_variants v WHERE v.product_id = p.id
        )
    `);

    console.log(`\n📊 ORPHAN PRODUCTS (no variants):`);
    console.log(`   ⚠️  Count: ${orphans.length}`);
    if (orphans.length > 0) {
      for (const p of orphans.slice(0, 10)) {
        console.log(`     - Product #${p.id}: "${p.name}"`);
      }
    }

    // 3. Check default variants with valid prices
    const invalidPrices = await dataSource.query(`
      SELECT p.id as product_id, p.name, v.id as variant_id, v.price
      FROM products p
      INNER JOIN product_variants v ON v.id = p.default_variant_id
      WHERE p.deleted_at IS NULL
        AND (v.price IS NULL OR v.price <= 0)
    `);

    console.log(`\n📊 DEFAULT VARIANT PRICE CHECK:`);
    console.log(`   ⚠️  Variants with invalid price: ${invalidPrices.length}`);
    if (invalidPrices.length > 0) {
      for (const item of invalidPrices.slice(0, 10)) {
        console.log(`     - "${item.name}" (Variant #${item.variant_id}): price = ${item.price}`);
      }
    }

    // 4. Check backup table exists
    try {
      const backup = await dataSource.query(`SELECT COUNT(*) as count FROM _backup_product_prices`);
      console.log(`\n📊 BACKUP TABLE: ✅ Exists (${backup[0].count} rows)`);
    } catch {
      console.log(`\n📊 BACKUP TABLE: ⚠️  Not found (no safety net for rollback)`);
    }

    // Summary
    const issues = withoutDefault.length + orphans.length + invalidPrices.length;
    console.log('\n═══════════════════════════════════════════════════════');
    if (issues === 0) {
      console.log('✅ All checks passed! Migration is healthy.');
    } else {
      console.log(`⚠️  Found ${issues} issue(s). Review above and fix manually.`);
    }
    console.log('═══════════════════════════════════════════════════════\n');
  } catch (error) {
    console.error('❌ Error during verification:', error);
  } finally {
    await dataSource.destroy();
  }
}

verifyPriceMigration()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
