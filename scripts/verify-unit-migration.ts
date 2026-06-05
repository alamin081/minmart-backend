/**
 * Unit System Migration Verification Script
 *
 * Run: npx ts-node scripts/verify-unit-migration.ts
 *
 * This script verifies the unit system migration by:
 * 1. Checking all variants have been migrated
 * 2. Flagging suspicious unit assignments (e.g., eggs in kg)
 * 3. Generating a JSON report
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

dotenv.config();

interface SuspiciousVariant {
  variantId: number;
  productId: number;
  productName: string;
  quantity: number;
  unit: string;
  reason: string;
  suggestion: string;
}

async function verifyMigration() {
  console.log('🔍 Starting Unit System Migration Verification...\n');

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

  const suspicious: SuspiciousVariant[] = [];
  let totalVariants = 0;
  let variantsWithUnits = 0;
  let variantsWithoutUnits = 0;

  try {
    // Get all variants with products
    const variants = await dataSource.query(`
      SELECT
        v.id as variant_id,
        v.product_id,
        v.quantity,
        v.unit,
        v.weight,
        p.name as product_name
      FROM product_variants v
      INNER JOIN products p ON v.product_id = p.id
      WHERE p.deleted_at IS NULL
    `);

    totalVariants = variants.length;
    console.log(`📊 Total variants found: ${totalVariants}\n`);

    for (const variant of variants) {
      if (variant.unit) {
        variantsWithUnits++;
      } else {
        variantsWithoutUnits++;
      }

      const productName = (variant.product_name || '').toLowerCase();
      const quantity = parseFloat(variant.quantity);
      const unit = variant.unit;

      if (!unit) continue; // Skip variants without units

      // Rule 1: Eggs should be in pieces/dozen/tray, not weight
      if (
        (productName.includes('egg') || productName.includes('ডিম')) &&
        unit === 'kg'
      ) {
        suspicious.push({
          variantId: variant.variant_id,
          productId: variant.product_id,
          productName: variant.product_name,
          quantity,
          unit,
          reason: 'Eggs are typically sold by count, not weight',
          suggestion: `Change unit to 'pc', 'dozen', or 'tray'`,
        });
      }

      // Rule 2: Milk/Juice should be in liters/ml, not weight
      if (
        (productName.includes('milk') ||
          productName.includes('juice') ||
          productName.includes('দুধ') ||
          productName.includes('জুস')) &&
        unit === 'kg'
      ) {
        suspicious.push({
          variantId: variant.variant_id,
          productId: variant.product_id,
          productName: variant.product_name,
          quantity,
          unit,
          reason: 'Liquids are typically measured in volume, not weight',
          suggestion: `Change unit to 'ltr' or 'ml'`,
        });
      }

      // Rule 3: Bottles/Cans should use bottle/can unit
      if (
        (productName.includes('bottle') ||
          productName.includes('can') ||
          productName.includes('বোতল')) &&
        unit === 'kg'
      ) {
        suspicious.push({
          variantId: variant.variant_id,
          productId: variant.product_id,
          productName: variant.product_name,
          quantity,
          unit,
          reason: 'Bottles/cans are typically counted, not weighed',
          suggestion: `Change unit to 'bottle' or 'can'`,
        });
      }

      // Rule 4: Very small quantities in kg (likely should be gm)
      if (unit === 'kg' && quantity > 0 && quantity < 0.1) {
        suspicious.push({
          variantId: variant.variant_id,
          productId: variant.product_id,
          productName: variant.product_name,
          quantity,
          unit,
          reason: 'Very small weight — might display better in grams',
          suggestion: `Consider changing to 'gm' (quantity: ${quantity * 1000} gm)`,
        });
      }

      // Rule 5: Decimal quantities for count units
      if (
        ['pc', 'dozen', 'box', 'bottle', 'can', 'pair'].includes(unit) &&
        quantity % 1 !== 0
      ) {
        suspicious.push({
          variantId: variant.variant_id,
          productId: variant.product_id,
          productName: variant.product_name,
          quantity,
          unit,
          reason: 'Count units should have whole number quantities',
          suggestion: `Round quantity to ${Math.round(quantity)} ${unit}`,
        });
      }
    }

    // Print report
    console.log('✅ Migration verification complete!\n');
    console.log('📈 STATISTICS:');
    console.log(`   Total variants:        ${totalVariants}`);
    console.log(`   Variants with units:    ${variantsWithUnits}`);
    console.log(`   Variants without units: ${variantsWithoutUnits}`);
    console.log(`   Suspicious variants:    ${suspicious.length}\n`);

    if (suspicious.length > 0) {
      console.log('⚠️  SUSPICIOUS VARIANTS FOUND:\n');

      suspicious.forEach((item, index) => {
        console.log(`${index + 1}. ${item.productName} (Variant #${item.variantId})`);
        console.log(`   Current: ${item.quantity} ${item.unit}`);
        console.log(`   Reason:  ${item.reason}`);
        console.log(`   Fix:     ${item.suggestion}\n`);
      });

      // Save report to file
      const reportPath = path.join(__dirname, '..', 'migration-verification-report.json');
      fs.writeFileSync(
        reportPath,
        JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            summary: {
              total: totalVariants,
              withUnits: variantsWithUnits,
              withoutUnits: variantsWithoutUnits,
              suspicious: suspicious.length,
            },
            suspiciousVariants: suspicious,
          },
          null,
          2,
        ),
      );

      console.log(`📄 Full report saved to: ${reportPath}`);
      console.log('\n⚡ ACTION REQUIRED:');
      console.log('   Review the suspicious variants and correct them manually.');
      console.log('   Run: npm run migration:fix\n');
    } else {
      console.log('✅ No suspicious variants found. Migration looks good!\n');
    }
  } catch (error) {
    console.error('❌ Error during verification:', error);
  } finally {
    await dataSource.destroy();
  }
}

verifyMigration()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('❌ Verification failed:', error);
    process.exit(1);
  });
