import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateHomepageLayoutConfigs1720726800000 implements MigrationInterface {
  name = 'CreateHomepageLayoutConfigs1720726800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ─── 1. Create homepage_layout_configs table ─────────────────
    await queryRunner.query(`
      CREATE TABLE "homepage_layout_configs" (
        "id"              SERIAL PRIMARY KEY,
        "placement_zone"  VARCHAR(30) UNIQUE NOT NULL,
        "layout_type"     VARCHAR(30) NOT NULL DEFAULT 'carousel',
        "settings"        JSONB,
        "is_active"       BOOLEAN NOT NULL DEFAULT true,
        "updated_by"      INTEGER,
        "created_at"      TIMESTAMP NOT NULL DEFAULT NOW(),
        "updated_at"      TIMESTAMP NOT NULL DEFAULT NOW(),

        -- Foreign Key Constraints
        CONSTRAINT "FK_homepage_layouts_updated_by"
          FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL,

        -- Check Constraints for Enums (PostgreSQL CHECK)
        CONSTRAINT "CHK_homepage_layouts_zone"
          CHECK ("placement_zone" IN ('HERO_TOP', 'HERO_BOTTOM', 'MID_PAGE', 'BOTTOM', 'SIDEBAR')),

        CONSTRAINT "CHK_homepage_layouts_type"
          CHECK ("layout_type" IN ('carousel', 'single', 'grid', 'hero_side', 'two_column', 'hero_cards', 'split', 'strip'))
      );
    `);

    // ─── 2. Create Indexes ───────────────────────────────────────
    await queryRunner.query(`
      CREATE INDEX "IDX_homepage_layouts_active" ON "homepage_layout_configs" ("is_active")
    `);

    // ─── 3. Seed Default Layout Configurations ───────────────────
    // Seeds configs for the 4 homepage zones to prevent layout failure on initial load.
    // settings contain safe initial parameters (autoplay true, slide animation).
    await queryRunner.query(`
      INSERT INTO "homepage_layout_configs" ("placement_zone", "layout_type", "settings") VALUES
      ('HERO_TOP', 'carousel', '{"auto_play": true, "transition_speed": 5000, "animation_type": "slide", "gap": "none", "border_radius": "rounded-2xl"}'),
      ('HERO_BOTTOM', 'carousel', '{"auto_play": true, "transition_speed": 5000, "animation_type": "slide", "gap": "none", "border_radius": "rounded-2xl"}'),
      ('MID_PAGE', 'two_column', '{"gap": "medium", "border_radius": "rounded-xl"}'),
      ('BOTTOM', 'single', '{"gap": "none", "border_radius": "none"}');
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // ─── 1. Drop Indexes ─────────────────────────────────────────
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_homepage_layouts_active"`);

    // ─── 2. Drop Table ───────────────────────────────────────────
    await queryRunner.query(`DROP TABLE IF EXISTS "homepage_layout_configs"`);
  }
}
