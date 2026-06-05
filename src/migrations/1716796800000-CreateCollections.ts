import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Create collections system
 *
 * Creates collections and collection_products tables for
 * manual and auto-generated product collections.
 */
export class CreateCollections1716796800000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Create collections system...\n');

    // Create collections table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS collections (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(255) UNIQUE NOT NULL,
        description TEXT,
        type VARCHAR(20) NOT NULL DEFAULT 'manual',
        rules JSONB,
        image_url VARCHAR(500),
        is_active BOOLEAN DEFAULT true,
        is_featured BOOLEAN DEFAULT false,
        display_order INTEGER DEFAULT 0,
        last_refreshed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('   ✅ collections table created');

    // Create collection_products table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS collection_products (
        id SERIAL PRIMARY KEY,
        collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        display_order INTEGER DEFAULT 0,
        added_at TIMESTAMP DEFAULT NOW(),
        CONSTRAINT unique_collection_product UNIQUE(collection_id, product_id)
      )
    `);
    console.log('   ✅ collection_products table created');

    // Create indexes
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_collections_slug ON collections(slug)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_collections_type ON collections(type)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_collections_featured ON collections(is_featured) WHERE is_featured = true`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_collection_products_collection ON collection_products(collection_id)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_collection_products_product ON collection_products(product_id)`);
    console.log('   ✅ 5 indexes created');

    console.log('\n═══════════════════════════════════════════════════════');
    console.log('✅ Collections system ready!');
    console.log('   Types: manual, auto');
    console.log('   Auto collections refresh hourly via cron');
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Dropping collections tables...\n');
    await queryRunner.query(`DROP TABLE IF EXISTS collection_products`);
    await queryRunner.query(`DROP TABLE IF EXISTS collections`);
    console.log('✅ Rollback complete\n');
  }
}
