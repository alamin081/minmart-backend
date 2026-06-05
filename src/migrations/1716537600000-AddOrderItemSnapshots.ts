import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Add Order Item Snapshot Columns
 *
 * Adds 7 new snapshot columns to order_items for complete order history:
 * - variant_name, product_slug, product_image_url
 * - compare_at_price, discount_applied, tax_amount
 * - variant_attributes (JSONB)
 *
 * Backfills existing orders from current product/variant data (best effort).
 */
export class AddOrderItemSnapshots1716537600000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Add order item snapshot columns...\n');

    // ── Step 1: Add new columns ──
    console.log('📋 Step 1: Adding snapshot columns...');
    await queryRunner.query(`
      ALTER TABLE order_items
        ADD COLUMN IF NOT EXISTS variant_name varchar(150),
        ADD COLUMN IF NOT EXISTS product_slug varchar(255),
        ADD COLUMN IF NOT EXISTS product_image_url varchar(500),
        ADD COLUMN IF NOT EXISTS compare_at_price decimal(10,2),
        ADD COLUMN IF NOT EXISTS discount_applied decimal(10,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS tax_amount decimal(10,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS variant_attributes jsonb DEFAULT '[]'
    `);
    console.log('   ✅ 7 columns added\n');

    // ── Step 2: Backfill existing orders (best effort) ──
    console.log('📋 Step 2: Backfilling existing orders from current data...');

    // Backfill variant_name and compare_at_price from product_variants
    const variantBackfill = await queryRunner.query(`
      UPDATE order_items oi
      SET
        variant_name = COALESCE(oi.variant_name, v.name),
        compare_at_price = COALESCE(oi.compare_at_price, v.compare_at_price)
      FROM product_variants v
      WHERE oi.variant_id = v.id
        AND (oi.variant_name IS NULL OR oi.compare_at_price IS NULL)
    `);
    console.log(`   ✅ Backfilled variant data for existing orders`);

    // Backfill product_slug from products
    const slugBackfill = await queryRunner.query(`
      UPDATE order_items oi
      SET product_slug = COALESCE(oi.product_slug, p.slug)
      FROM products p
      WHERE oi.product_id = p.id
        AND oi.product_slug IS NULL
    `);
    console.log(`   ✅ Backfilled product slugs`);

    // Backfill product_image_url from product_images (primary image)
    const imageBackfill = await queryRunner.query(`
      UPDATE order_items oi
      SET product_image_url = COALESCE(
        oi.product_image_url,
        COALESCE(
          img.image_url,
          '/api/images/' || img.id::text
        )
      )
      FROM (
        SELECT DISTINCT ON (product_id) id, product_id, image_url
        FROM product_images
        ORDER BY product_id, sort_order ASC, id ASC
      ) img
      WHERE oi.product_id = img.product_id
        AND oi.product_image_url IS NULL
    `);
    console.log(`   ✅ Backfilled product image URLs`);

    // Calculate discount_applied for existing orders where discount_price was used
    await queryRunner.query(`
      UPDATE order_items oi
      SET discount_applied = CASE
        WHEN v.discount_price IS NOT NULL AND v.discount_price < v.price
          THEN (v.price - v.discount_price) * oi.quantity
        ELSE 0
      END
      FROM product_variants v
      WHERE oi.variant_id = v.id
        AND oi.discount_applied = 0
    `);
    console.log(`   ✅ Calculated discount_applied for existing orders`);

    // Backfill variant_attributes from attribute values
    await queryRunner.query(`
      UPDATE order_items oi
      SET variant_attributes = COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'name', COALESCE(pa.name, 'Unknown'),
              'value', COALESCE(pav.value, '')
            )
          )
          FROM product_variant_attribute_values pvav
          JOIN product_attribute_values pav ON pav.id = pvav.attribute_value_id
          JOIN product_attributes pa ON pa.id = pav.attribute_id
          WHERE pvav.variant_id = oi.variant_id
        ),
        '[]'::jsonb
      )
      WHERE oi.variant_id IS NOT NULL
        AND (oi.variant_attributes IS NULL OR oi.variant_attributes = '[]'::jsonb)
    `);
    console.log(`   ✅ Backfilled variant attributes\n`);

    // ── Step 3: Summary ──
    const total = await queryRunner.query(`SELECT COUNT(*) as count FROM order_items`);
    const withName = await queryRunner.query(`SELECT COUNT(*) as count FROM order_items WHERE variant_name IS NOT NULL`);
    const withImage = await queryRunner.query(`SELECT COUNT(*) as count FROM order_items WHERE product_image_url IS NOT NULL`);

    console.log('═══════════════════════════════════════════════════════');
    console.log('✅ Migration complete!');
    console.log(`   Total order items: ${total[0].count}`);
    console.log(`   With variant_name: ${withName[0].count}`);
    console.log(`   With product_image: ${withImage[0].count}`);
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Removing snapshot columns...\n');

    await queryRunner.query(`
      ALTER TABLE order_items
        DROP COLUMN IF EXISTS variant_name,
        DROP COLUMN IF EXISTS product_slug,
        DROP COLUMN IF EXISTS product_image_url,
        DROP COLUMN IF EXISTS compare_at_price,
        DROP COLUMN IF EXISTS discount_applied,
        DROP COLUMN IF EXISTS tax_amount,
        DROP COLUMN IF EXISTS variant_attributes
    `);

    console.log('✅ Rollback complete: snapshot columns removed\n');
  }
}
