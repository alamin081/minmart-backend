import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Create product_tags table
 *
 * Simple tag system for product filtering and curated lists.
 * Predefined tags: organic, new, bestseller, premium, sale, imported, local, featured, seasonal
 */
export class CreateProductTags1716710400000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Create product_tags table...\n');

    // Create table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS product_tags (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        tag VARCHAR(50) NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        CONSTRAINT unique_product_tag UNIQUE(product_id, tag)
      )
    `);
    console.log('   ✅ product_tags table created');

    // Create indexes
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_product_tags_product ON product_tags(product_id)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_product_tags_tag ON product_tags(tag)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_product_tags_combined ON product_tags(product_id, tag)`);
    console.log('   ✅ 3 indexes created');

    const total = await queryRunner.query(`SELECT COUNT(*) as count FROM products`);
    console.log(`\n═══════════════════════════════════════════════════════`);
    console.log(`✅ Migration complete! product_tags table ready`);
    console.log(`   Products available for tagging: ${total[0].count}`);
    console.log(`   Valid tags: organic, new, bestseller, premium, sale, imported, local, featured, seasonal`);
    console.log(`═══════════════════════════════════════════════════════\n`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Dropping product_tags table...\n');
    await queryRunner.query(`DROP TABLE IF EXISTS product_tags`);
    console.log('✅ Rollback complete\n');
  }
}
