import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Drop deprecated discount_price column from product_variants.
 *
 * The new pricing model uses only:
 *   - price           → Selling price (customer pays this)
 *   - compare_at_price → Original/MRP price (shown as strike-through)
 *
 * Discount is calculated as: compare_at_price > price
 */
export class DropDiscountPriceColumn1720554000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // Safety: Check if the column exists before dropping
    const hasColumn = await queryRunner.hasColumn('product_variants', 'discount_price');
    if (hasColumn) {
      console.log('   Dropping discount_price column from product_variants...');
      await queryRunner.query(`
        ALTER TABLE product_variants DROP COLUMN IF EXISTS discount_price;
      `);
      console.log('   ✅ Dropped: discount_price column');
    } else {
      console.log('   ⏭️  discount_price column does not exist, skipping.');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restore the column (nullable, no data recovery)
    console.log('   Restoring discount_price column on product_variants...');
    await queryRunner.query(`
      ALTER TABLE product_variants
        ADD COLUMN IF NOT EXISTS discount_price decimal(10,2);
    `);
    console.log('   ✅ Restored: discount_price column (data not recoverable)');
  }
}
