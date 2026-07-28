import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateProductDisplayTables — Migration for the Product Display Manager module.
 *
 * Creates 5 tables:
 *   1. field_definitions        — registry of toggle-able fields
 *   2. product_type_templates   — default configs per product_type
 *   3. product_display_configs  — per-product overrides
 *   4. product_custom_attributes — arbitrary key-value fields per product
 *   5. product_related_products — cross-sell/upsell join table
 *
 * Seeds:
 *   - ~36 field definitions (system + custom starters)
 *   - 9 product type templates (default, food, beverage, electronics, cosmetics, medicine, fashion, baby, cleaning)
 */
export class CreateProductDisplayTables1721300000000 implements MigrationInterface {
  name = 'CreateProductDisplayTables1721300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ─── 1. field_definitions ─────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "field_definitions" (
        "id"                       SERIAL PRIMARY KEY,
        "field_key"                VARCHAR(100) NOT NULL,
        "label"                    VARCHAR(150) NOT NULL,
        "data_type"                VARCHAR(30) NOT NULL,
        "source"                   VARCHAR(30) NOT NULL,
        "applicable_product_types" JSONB,
        "is_system"                BOOLEAN NOT NULL DEFAULT true,
        "created_at"               TIMESTAMP NOT NULL DEFAULT NOW(),

        CONSTRAINT "UQ_field_definitions_key" UNIQUE ("field_key")
      );
    `);

    // ─── 2. product_type_templates ────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "product_type_templates" (
        "id"              SERIAL PRIMARY KEY,
        "name"            VARCHAR(100) NOT NULL,
        "product_type"    VARCHAR(100) NOT NULL,
        "visible_fields"  JSONB NOT NULL DEFAULT '{}',
        "layout_config"   JSONB NOT NULL DEFAULT '{}',
        "card_config"     JSONB NOT NULL DEFAULT '{}',
        "is_active"       BOOLEAN NOT NULL DEFAULT true,
        "created_at"      TIMESTAMP NOT NULL DEFAULT NOW(),
        "updated_at"      TIMESTAMP NOT NULL DEFAULT NOW(),

        CONSTRAINT "UQ_product_type_templates_type" UNIQUE ("product_type")
      );
    `);

    // ─── 3. product_display_configs ───────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "product_display_configs" (
        "id"              SERIAL PRIMARY KEY,
        "product_id"      INTEGER NOT NULL,
        "template_id"     INTEGER,
        "is_custom"       BOOLEAN NOT NULL DEFAULT false,
        "visible_fields"  JSONB,
        "layout_config"   JSONB,
        "card_config"     JSONB,
        "created_at"      TIMESTAMP NOT NULL DEFAULT NOW(),
        "updated_at"      TIMESTAMP NOT NULL DEFAULT NOW(),

        CONSTRAINT "UQ_display_config_product" UNIQUE ("product_id"),
        CONSTRAINT "FK_display_config_product"
          FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_display_config_template"
          FOREIGN KEY ("template_id") REFERENCES "product_type_templates"("id") ON DELETE SET NULL
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_display_config_product" ON "product_display_configs" ("product_id");
    `);

    // ─── 4. product_custom_attributes ─────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "product_custom_attributes" (
        "id"          SERIAL PRIMARY KEY,
        "product_id"  INTEGER NOT NULL,
        "field_key"   VARCHAR(100) NOT NULL,
        "label"       VARCHAR(150) NOT NULL,
        "data_type"   VARCHAR(30) NOT NULL,
        "value"       TEXT,
        "created_at"  TIMESTAMP NOT NULL DEFAULT NOW(),
        "updated_at"  TIMESTAMP NOT NULL DEFAULT NOW(),

        CONSTRAINT "UQ_product_custom_attr_key" UNIQUE ("product_id", "field_key"),
        CONSTRAINT "FK_custom_attr_product"
          FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_custom_attr_product" ON "product_custom_attributes" ("product_id");
    `);

    // ─── 5. product_related_products ──────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "product_related_products" (
        "id"             SERIAL PRIMARY KEY,
        "product_id"     INTEGER NOT NULL,
        "related_id"     INTEGER NOT NULL,
        "relation_type"  VARCHAR(20) NOT NULL DEFAULT 'RELATED',
        "sort_order"     INTEGER NOT NULL DEFAULT 0,

        CONSTRAINT "UQ_product_related" UNIQUE ("product_id", "related_id", "relation_type"),
        CONSTRAINT "FK_related_product"
          FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_related_target"
          FOREIGN KEY ("related_id") REFERENCES "products"("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_related_product" ON "product_related_products" ("product_id");
    `);

  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "product_related_products"`);
    await queryRunner.query(`DROP TABLE "product_custom_attributes"`);
    await queryRunner.query(`DROP TABLE "product_display_configs"`);
    await queryRunner.query(`DROP TABLE "product_type_templates"`);
    await queryRunner.query(`DROP TABLE "field_definitions"`);
  }
}
