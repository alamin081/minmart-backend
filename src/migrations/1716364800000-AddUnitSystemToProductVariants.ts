import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Add Unit System to Product Variants
 *
 * Adds quantity, unit (enum), and compare_at_price columns to product_variants.
 * Migrates existing weight data → quantity with unit='kg'.
 * Adds unit snapshot columns to order_items for historical accuracy.
 */
export class AddUnitSystemToProductVariants1716364800000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create PostgreSQL enum type for unit values
    await queryRunner.query(`
      CREATE TYPE unit_type_enum AS ENUM (
        'kg', 'gm', 'mg',
        'ltr', 'ml',
        'pc', 'dozen', 'pair',
        'pack', 'box', 'bag', 'tray', 'carton',
        'bottle', 'can', 'jar', 'tub',
        'sachet', 'pouch', 'strip',
        'bunch', 'bundle', 'set'
      )
    `);

    // 2. Add new columns to product_variants
    await queryRunner.query(`
      ALTER TABLE product_variants
        ADD COLUMN IF NOT EXISTS quantity decimal(8,3),
        ADD COLUMN IF NOT EXISTS unit unit_type_enum,
        ADD COLUMN IF NOT EXISTS compare_at_price decimal(10,2)
    `);

    // 3. Migrate existing weight data → quantity with unit='kg'
    await queryRunner.query(`
      UPDATE product_variants
      SET quantity = weight, unit = 'kg'
      WHERE weight IS NOT NULL
        AND quantity IS NULL
    `);

    // 4. Add CHECK constraint: quantity must be > 0 when provided
    await queryRunner.query(`
      ALTER TABLE product_variants
        ADD CONSTRAINT chk_pv_quantity_positive
        CHECK (quantity > 0 OR quantity IS NULL)
    `);

    // 5. Create index on unit for filtering
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_product_variants_unit
      ON product_variants(unit)
      WHERE unit IS NOT NULL
    `);

    // 6. Add unit snapshot columns to order_items
    await queryRunner.query(`
      ALTER TABLE order_items
        ADD COLUMN IF NOT EXISTS variant_unit varchar(20),
        ADD COLUMN IF NOT EXISTS variant_quantity decimal(8,3)
    `);

    // Log completion
    console.log('✅ Migration complete: Unit system added to product_variants');
    console.log('   - quantity, unit, compare_at_price columns added');
    console.log('   - Existing weight data migrated to quantity with unit=kg');
    console.log('   - CHECK constraint added for quantity > 0');
    console.log('   - order_items snapshot columns added');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. Remove order_items snapshot columns
    await queryRunner.query(`
      ALTER TABLE order_items
        DROP COLUMN IF EXISTS variant_unit,
        DROP COLUMN IF EXISTS variant_quantity
    `);

    // 2. Remove index
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_product_variants_unit
    `);

    // 3. Remove CHECK constraint
    await queryRunner.query(`
      ALTER TABLE product_variants
        DROP CONSTRAINT IF EXISTS chk_pv_quantity_positive
    `);

    // 4. Remove new columns from product_variants
    await queryRunner.query(`
      ALTER TABLE product_variants
        DROP COLUMN IF EXISTS quantity,
        DROP COLUMN IF EXISTS unit,
        DROP COLUMN IF EXISTS compare_at_price
    `);

    // 5. Drop the enum type
    await queryRunner.query(`
      DROP TYPE IF EXISTS unit_type_enum
    `);

    console.log('✅ Rollback complete: Unit system removed from product_variants');
  }
}
