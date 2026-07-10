import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePromoBanners1720640400000 implements MigrationInterface {
  name = 'CreatePromoBanners1720640400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ─── Create promo_banners table ─────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "promo_banners" (
        "id"                SERIAL PRIMARY KEY,

        -- Content
        "heading"           VARCHAR(255),
        "sub_heading"       VARCHAR(500),
        "alt_text"          VARCHAR(255),
        "cta_text"          VARCHAR(100),
        "cta_color"         VARCHAR(20),

        -- Image Storage (mirrors product_images dual-mode pattern)
        "image_data"        BYTEA,
        "image_url"         VARCHAR(500),
        "mime_type"         VARCHAR(50),
        "file_size"         INTEGER,
        "original_filename" VARCHAR(255),

        -- Target Linking (decoupled via nullable FKs)
        "target_type"       VARCHAR(20) NOT NULL DEFAULT 'none',
        "collection_id"     INTEGER,
        "category_id"       INTEGER,
        "product_id"        INTEGER,
        "target_url"        VARCHAR(500),

        -- Display
        "placement_zone"    VARCHAR(30) NOT NULL DEFAULT 'HERO_TOP',
        "sort_order"        INTEGER NOT NULL DEFAULT 0,
        "is_active"         BOOLEAN NOT NULL DEFAULT true,

        -- Scheduling
        "start_at"          TIMESTAMP,
        "end_at"            TIMESTAMP,

        -- Audit
        "created_by"        INTEGER,
        "updated_by"        INTEGER,
        "deleted_by"        INTEGER,
        "created_at"        TIMESTAMP NOT NULL DEFAULT NOW(),
        "updated_at"        TIMESTAMP NOT NULL DEFAULT NOW(),
        "deleted_at"        TIMESTAMP,

        -- Foreign Keys
        CONSTRAINT "FK_promo_banners_collection"
          FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_promo_banners_category"
          FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_promo_banners_product"
          FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_promo_banners_created_by"
          FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_promo_banners_updated_by"
          FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_promo_banners_deleted_by"
          FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL
      );
    `);

    // ─── Indexes ────────────────────────────────────────────────
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_placement" ON "promo_banners" ("placement_zone")`);
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_active" ON "promo_banners" ("is_active")`);
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_schedule" ON "promo_banners" ("start_at", "end_at")`);
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_sort" ON "promo_banners" ("placement_zone", "sort_order")`);
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_deleted" ON "promo_banners" ("deleted_at")`);
    await queryRunner.query(`CREATE INDEX "IDX_promo_banners_target_type" ON "promo_banners" ("target_type")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_target_type"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_deleted"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_sort"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_schedule"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_active"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_promo_banners_placement"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "promo_banners"`);
  }
}
