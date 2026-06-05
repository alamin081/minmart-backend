import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Upgrade to Enterprise Full-Text Search
 *
 * 1. Adds search_vector (tsvector) column to products
 * 2. Creates GIN index for fast full-text search
 * 3. Creates trigger to auto-maintain search_vector on INSERT/UPDATE
 * 4. Backfills search_vector for all existing products
 * 5. Adds pg_trgm extension + trigram index for autocomplete
 * 6. Creates search_logs table for analytics
 */
export class UpgradeFullTextSearch1716883200000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Enterprise full-text search...\n');

    // ── Step 1: Add search_vector column ──
    console.log('📋 Step 1: Adding search_vector column...');
    await queryRunner.query(`
      ALTER TABLE products ADD COLUMN IF NOT EXISTS search_vector tsvector
    `);
    console.log('   ✅ search_vector column added\n');

    // ── Step 2: Create GIN index ──
    console.log('📋 Step 2: Creating GIN index...');
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_products_search_vector
      ON products USING GIN(search_vector)
    `);
    console.log('   ✅ GIN index created\n');

    // ── Step 3: Create trigger function ──
    console.log('📋 Step 3: Creating search vector trigger...');
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION products_search_vector_update() RETURNS trigger AS $$
      BEGIN
        NEW.search_vector :=
          setweight(to_tsvector('english', COALESCE(NEW.name, '')), 'A') ||
          setweight(to_tsvector('english', COALESCE(NEW.description, '')), 'B') ||
          setweight(to_tsvector('english', COALESCE(NEW.keywords, '')), 'C');
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);

    // Drop existing trigger if it exists, then create
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_products_search_vector ON products
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_products_search_vector
      BEFORE INSERT OR UPDATE OF name, description, keywords
      ON products
      FOR EACH ROW
      EXECUTE FUNCTION products_search_vector_update()
    `);
    console.log('   ✅ Trigger created (fires on INSERT/UPDATE of name, description, keywords)\n');

    // ── Step 4: Backfill search_vector for existing products ──
    console.log('📋 Step 4: Backfilling search_vector for existing products...');
    const result = await queryRunner.query(`
      UPDATE products SET search_vector =
        setweight(to_tsvector('english', COALESCE(name, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(description, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(keywords, '')), 'C')
      WHERE search_vector IS NULL OR search_vector = ''::tsvector
    `);
    console.log(`   ✅ ${result?.[1] || 0} products backfilled\n`);

    // ── Step 5: Trigram extension + index for autocomplete ──
    console.log('📋 Step 5: Setting up trigram for autocomplete...');
    try {
      await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
      await queryRunner.query(`
        CREATE INDEX IF NOT EXISTS idx_products_name_trgm
        ON products USING GIN(name gin_trgm_ops)
      `);
      console.log('   ✅ pg_trgm extension + trigram index created\n');
    } catch (err) {
      console.log(`   ⚠️  pg_trgm setup skipped (may need superuser): ${err.message}\n`);
    }

    // ── Step 6: Create search_logs table ──
    console.log('📋 Step 6: Creating search_logs table...');
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS search_logs (
        id SERIAL PRIMARY KEY,
        query VARCHAR(500) NOT NULL,
        normalized_query VARCHAR(500) NOT NULL,
        result_count INTEGER DEFAULT 0,
        user_id INTEGER,
        filters JSONB,
        execution_time_ms INTEGER DEFAULT 0,
        clicked_product_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_search_logs_normalized ON search_logs(normalized_query)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_search_logs_created ON search_logs(created_at)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_search_logs_query ON search_logs(query)`);
    console.log('   ✅ search_logs table created with 3 indexes\n');

    // ── Step 7: Drop old on-the-fly GIN index (replaced by stored vector) ──
    console.log('📋 Step 7: Cleaning up old search indexes...');
    try {
      await queryRunner.query(`DROP INDEX IF EXISTS idx_products_search`);
      console.log('   ✅ Old idx_products_search dropped (replaced by search_vector GIN)\n');
    } catch {
      console.log('   ⚠️  No old index to drop\n');
    }

    // ── Summary ──
    const total = await queryRunner.query(`SELECT COUNT(*) as count FROM products WHERE search_vector IS NOT NULL`);
    console.log('═══════════════════════════════════════════════════════');
    console.log('✅ Enterprise full-text search ready!');
    console.log(`   Products with search_vector: ${total[0].count}`);
    console.log('   Weights: A=name, B=description, C=keywords');
    console.log('   Trigger: auto-updates on INSERT/UPDATE');
    console.log('   Autocomplete: trigram similarity');
    console.log('   Analytics: search_logs table');
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Removing full-text search infrastructure...\n');

    // Drop search_logs table
    await queryRunner.query(`DROP TABLE IF EXISTS search_logs`);

    // Drop trigger
    await queryRunner.query(`DROP TRIGGER IF EXISTS trg_products_search_vector ON products`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS products_search_vector_update()`);

    // Drop indexes
    await queryRunner.query(`DROP INDEX IF EXISTS idx_products_search_vector`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_products_name_trgm`);

    // Drop column
    await queryRunner.query(`ALTER TABLE products DROP COLUMN IF EXISTS search_vector`);

    // Restore old on-the-fly index
    try {
      await queryRunner.query(`
        CREATE INDEX idx_products_search ON products
        USING GIN (to_tsvector('english', COALESCE(name, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(keywords, '')))
      `);
    } catch {
      // ignore
    }

    console.log('✅ Rollback complete\n');
  }
}
