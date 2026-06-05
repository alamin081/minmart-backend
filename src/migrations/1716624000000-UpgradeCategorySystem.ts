import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Upgrade Category System
 *
 * Adds hierarchy (level, path), UI customization (icon, banner, theme_color),
 * visibility flags, SEO fields, and metadata JSONB.
 * Changes slug from global unique to sibling-level unique (parent_id + slug).
 * Backfills level and path for existing categories.
 */
export class UpgradeCategorySystem1716624000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Upgrade category system...\n');

    // ── Step 1: Add new columns ──
    console.log('📋 Step 1: Adding new columns...');
    await queryRunner.query(`
      ALTER TABLE categories
        ADD COLUMN IF NOT EXISTS level int DEFAULT 1,
        ADD COLUMN IF NOT EXISTS path varchar(500),
        ADD COLUMN IF NOT EXISTS icon varchar(255),
        ADD COLUMN IF NOT EXISTS banner_image varchar(500),
        ADD COLUMN IF NOT EXISTS theme_color varchar(20),
        ADD COLUMN IF NOT EXISTS is_featured boolean DEFAULT false,
        ADD COLUMN IF NOT EXISTS show_in_homepage boolean DEFAULT false,
        ADD COLUMN IF NOT EXISTS show_in_menu boolean DEFAULT true,
        ADD COLUMN IF NOT EXISTS seo_title varchar(255),
        ADD COLUMN IF NOT EXISTS seo_description text,
        ADD COLUMN IF NOT EXISTS seo_keywords text,
        ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'
    `);
    console.log('   ✅ 12 columns added\n');

    // ── Step 2: Create indexes ──
    console.log('📋 Step 2: Creating indexes...');
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_categories_level ON categories(level)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_categories_path ON categories(path)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_categories_is_featured ON categories(is_featured) WHERE is_featured = true`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_categories_show_in_menu ON categories(show_in_menu) WHERE show_in_menu = true`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id)`);
    console.log('   ✅ 5 indexes created\n');

    // ── Step 3: Change slug uniqueness from global to sibling-level ──
    console.log('📋 Step 3: Changing slug uniqueness to sibling-level...');

    // Drop old global unique constraint on slug
    try {
      const constraints = await queryRunner.query(`
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        WHERE rel.relname = 'categories'
          AND con.contype = 'u'
          AND EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = rel.oid
              AND a.attnum = ANY(con.conkey)
              AND a.attname = 'slug'
          )
      `);

      for (const c of constraints) {
        await queryRunner.query(`ALTER TABLE categories DROP CONSTRAINT IF EXISTS "${c.conname}"`);
        console.log(`   Dropped global unique constraint: ${c.conname}`);
      }

      // Also drop any unique index on slug alone
      const indexes = await queryRunner.query(`
        SELECT indexname FROM pg_indexes
        WHERE tablename = 'categories'
          AND indexdef LIKE '%UNIQUE%'
          AND indexdef LIKE '%slug%'
          AND indexdef NOT LIKE '%parent%'
      `);
      for (const idx of indexes) {
        await queryRunner.query(`DROP INDEX IF EXISTS "${idx.indexname}"`);
        console.log(`   Dropped unique index: ${idx.indexname}`);
      }
    } catch (err) {
      console.log(`   ⚠️  Could not drop old slug constraint: ${err.message}`);
    }

    // Create new composite unique index (parent_id + slug)
    // Note: NULL parent_id values are treated as distinct by PostgreSQL
    // so root categories with same slug will be caught separately
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_categories_parent_slug"
      ON categories(COALESCE(parent_id, 0), slug)
    `);
    console.log('   ✅ Sibling-level unique constraint created\n');

    // ── Step 4: Backfill level and path for existing categories ──
    console.log('📋 Step 4: Backfilling level and path...');

    // Recursive CTE to calculate level and path for all categories
    await queryRunner.query(`
      WITH RECURSIVE cat_tree AS (
        -- Base case: root categories (no parent)
        SELECT
          id,
          slug,
          parent_id,
          1 as calc_level,
          slug::varchar(500) as calc_path
        FROM categories
        WHERE parent_id IS NULL

        UNION ALL

        -- Recursive case: children
        SELECT
          c.id,
          c.slug,
          c.parent_id,
          ct.calc_level + 1,
          (ct.calc_path || '/' || c.slug)::varchar(500)
        FROM categories c
        INNER JOIN cat_tree ct ON c.parent_id = ct.id
      )
      UPDATE categories cat
      SET
        level = ct.calc_level,
        path = ct.calc_path
      FROM cat_tree ct
      WHERE cat.id = ct.id
    `);

    const levelCounts = await queryRunner.query(`
      SELECT level, COUNT(*) as count
      FROM categories
      GROUP BY level
      ORDER BY level
    `);
    console.log('   Backfill results:');
    for (const row of levelCounts) {
      console.log(`     Level ${row.level}: ${row.count} categories`);
    }
    console.log('');

    const total = await queryRunner.query(`SELECT COUNT(*) as count FROM categories`);
    const withPath = await queryRunner.query(`SELECT COUNT(*) as count FROM categories WHERE path IS NOT NULL`);

    console.log('═══════════════════════════════════════════════════════');
    console.log('✅ Migration complete!');
    console.log(`   Total categories: ${total[0].count}`);
    console.log(`   With path: ${withPath[0].count}`);
    console.log('   Slug uniqueness: sibling-level (parent_id + slug)');
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Removing category upgrade columns...\n');

    // Drop composite unique index
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_categories_parent_slug"`);

    // Restore global unique constraint on slug
    try {
      await queryRunner.query(`
        ALTER TABLE categories ADD CONSTRAINT "UQ_categories_slug" UNIQUE (slug)
      `);
    } catch (err) {
      console.log(`   ⚠️  Could not restore global slug constraint: ${err.message}`);
    }

    // Drop new indexes
    await queryRunner.query(`DROP INDEX IF EXISTS idx_categories_level`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_categories_path`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_categories_is_featured`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_categories_show_in_menu`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_categories_parent_id`);

    // Drop new columns
    await queryRunner.query(`
      ALTER TABLE categories
        DROP COLUMN IF EXISTS level,
        DROP COLUMN IF EXISTS path,
        DROP COLUMN IF EXISTS icon,
        DROP COLUMN IF EXISTS banner_image,
        DROP COLUMN IF EXISTS theme_color,
        DROP COLUMN IF EXISTS is_featured,
        DROP COLUMN IF EXISTS show_in_homepage,
        DROP COLUMN IF EXISTS show_in_menu,
        DROP COLUMN IF EXISTS seo_title,
        DROP COLUMN IF EXISTS seo_description,
        DROP COLUMN IF EXISTS seo_keywords,
        DROP COLUMN IF EXISTS metadata
    `);

    console.log('✅ Rollback complete\n');
  }
}
