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

    // ═══════════════════════════════════════════════════════════════
    // SEED: Field Definitions
    // ═══════════════════════════════════════════════════════════════

    await queryRunner.query(`
      INSERT INTO "field_definitions" ("field_key", "label", "data_type", "source", "applicable_product_types", "is_system") VALUES
      -- PRODUCT_CORE fields (from products table)
      ('category',              'Category',              'TEXT',            'PRODUCT_CORE', NULL, true),
      ('brand',                 'Brand',                 'TEXT',            'PRODUCT_CORE', NULL, true),
      ('tags',                  'Tags / Badges',         'LIST',            'PRODUCT_CORE', NULL, true),
      ('product_type',          'Product Type',          'TEXT',            'PRODUCT_CORE', NULL, true),
      ('model_name',            'Model Name',            'TEXT',            'PRODUCT_CORE', '["electronics"]', true),
      ('fragrance',             'Fragrance',             'TEXT',            'PRODUCT_CORE', '["cosmetics"]', true),
      ('item_form',             'Item Form',             'TEXT',            'PRODUCT_CORE', '["cosmetics","medicine"]', true),
      ('key_features',          'Key Features',          'LIST',            'PRODUCT_CORE', NULL, true),
      ('packaging_type',        'Packaging Type',        'TEXT',            'PRODUCT_CORE', NULL, true),
      ('material_type_free',    'Material Type',         'TEXT',            'PRODUCT_CORE', '["fashion"]', true),
      ('ingredients',           'Ingredients',           'RICH_TEXT',       'PRODUCT_CORE', '["food","beverage","cosmetics","medicine"]', true),
      ('usage_instruction',     'Usage Instructions',    'RICH_TEXT',       'PRODUCT_CORE', '["cosmetics","medicine","cleaning","baby"]', true),
      ('is_hypoallergenic',     'Hypoallergenic',        'BOOLEAN',         'PRODUCT_CORE', '["cosmetics","baby"]', true),
      ('country_of_origin',     'Country of Origin',     'TEXT',            'PRODUCT_CORE', NULL, true),
      ('shelf_life',            'Shelf Life',            'TEXT',            'PRODUCT_CORE', '["food","beverage","cosmetics","medicine"]', true),
      ('manufacturer_info',     'Manufacturer Info',     'KEY_VALUE_LIST',  'PRODUCT_CORE', NULL, true),
      ('seller_info',           'Seller Info',           'KEY_VALUE_LIST',  'PRODUCT_CORE', NULL, true),
      ('disclaimer',            'Disclaimer',            'RICH_TEXT',       'PRODUCT_CORE', NULL, true),
      ('customer_care_details', 'Customer Care',         'TEXT',            'PRODUCT_CORE', NULL, true),
      ('bsti_approved',         'BSTI Approved',         'BOOLEAN',         'PRODUCT_CORE', NULL, true),
      ('halal_certified',       'Halal Certified',       'BOOLEAN',         'PRODUCT_CORE', '["food","beverage"]', true),
      ('vat_applicable',        'VAT Applicable',        'BOOLEAN',         'PRODUCT_CORE', NULL, true),
      ('made_in_bangladesh',    'Made in Bangladesh',    'BOOLEAN',         'PRODUCT_CORE', NULL, true),
      ('average_rating',        'Rating',                'NUMBER',          'PRODUCT_CORE', NULL, true),
      ('total_reviews',         'Review Count',          'NUMBER',          'PRODUCT_CORE', NULL, true),
      ('description',           'Full Description',      'RICH_TEXT',       'PRODUCT_CORE', NULL, true),

      -- VARIANT_CORE fields (from product_variants table)
      ('price',                 'Price',                 'NUMBER',          'VARIANT_CORE', NULL, true),
      ('compare_at_price',      'MRP / Strike Price',    'NUMBER',          'VARIANT_CORE', NULL, true),
      ('quantity_unit',         'Pack Size',             'TEXT',            'VARIANT_CORE', NULL, true),
      ('barcode',               'Barcode',               'TEXT',            'VARIANT_CORE', NULL, true),
      ('variant_attributes',    'Attributes (Color/Size)','KEY_VALUE_LIST', 'VARIANT_CORE', NULL, true),

      -- MEDIA fields
      ('gallery',               'Image Gallery',         'IMAGE',           'MEDIA', NULL, true),

      -- CUSTOM_ATTRIBUTE starters (is_system = false)
      ('nutrition_facts',       'Nutrition Facts',       'KEY_VALUE_LIST',  'CUSTOM_ATTRIBUTE', '["food","beverage"]', false),
      ('warranty_details',      'Warranty Details',      'RICH_TEXT',       'CUSTOM_ATTRIBUTE', '["electronics"]', false),
      ('return_policy',         'Return Policy',         'RICH_TEXT',       'CUSTOM_ATTRIBUTE', NULL, false),
      ('video_url',             'Product Video',         'URL',             'CUSTOM_ATTRIBUTE', NULL, false),
      ('model_3d_url',          '3D Model',              'URL',             'CUSTOM_ATTRIBUTE', NULL, false),
      ('promotional_text',      'Promotional Text',      'TEXT',            'CUSTOM_ATTRIBUTE', NULL, false),
      ('custom_badge',          'Custom Badge',          'TEXT',            'CUSTOM_ATTRIBUTE', NULL, false),
      ('downloadable_file',     'Downloadable File',     'URL',             'CUSTOM_ATTRIBUTE', NULL, false);
    `);

    // ═══════════════════════════════════════════════════════════════
    // SEED: Product Type Templates (9 templates)
    // ═══════════════════════════════════════════════════════════════

    // --- DEFAULT template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Default Template', 'default',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         description: true, country_of_origin: true, manufacturer_info: true,
         seller_info: true, disclaimer: true, customer_care_details: true,
         bsti_approved: true, halal_certified: true, vat_applicable: true,
         made_in_bangladesh: true, average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 0,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 1,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance & Legal', order: 2,
             fields: ['bsti_approved', 'halal_certified', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 3,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- FOOD template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Food & Grocery', 'food',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, description: true, shelf_life: true,
         country_of_origin: true, packaging_type: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         halal_certified: true, bsti_approved: true, vat_applicable: true,
         made_in_bangladesh: true, average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 0,
             fields: ['brand', 'key_features', 'quantity_unit', 'packaging_type', 'shelf_life', 'country_of_origin'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Ingredients', order: 1,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 2,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Certifications', order: 3,
             fields: ['halal_certified', 'bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 4,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- BEVERAGE template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Beverages', 'beverage',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, description: true, shelf_life: true,
         country_of_origin: true, packaging_type: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         halal_certified: true, bsti_approved: true, vat_applicable: true,
         made_in_bangladesh: true, average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 0,
             fields: ['brand', 'key_features', 'quantity_unit', 'packaging_type', 'shelf_life', 'country_of_origin'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Ingredients', order: 1,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 2,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Certifications', order: 3,
             fields: ['halal_certified', 'bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 4,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- ELECTRONICS template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Electronics', 'electronics',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         model_name: true, description: true, country_of_origin: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         customer_care_details: true, bsti_approved: true, vat_applicable: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
         variant_attributes: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Key Specifications', order: 0,
             fields: ['brand', 'model_name', 'key_features', 'variant_attributes'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 1,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance & Certification', order: 2,
             fields: ['bsti_approved', 'vat_applicable', 'country_of_origin'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Support', order: 3,
             fields: ['manufacturer_info', 'seller_info', 'customer_care_details', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- COSMETICS template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Cosmetics & Beauty', 'cosmetics',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, fragrance: true, item_form: true,
         is_hypoallergenic: true, usage_instruction: true,
         description: true, shelf_life: true, country_of_origin: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         bsti_approved: true, vat_applicable: true, made_in_bangladesh: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 0,
             fields: ['brand', 'key_features', 'fragrance', 'item_form', 'is_hypoallergenic', 'quantity_unit'] },
           { key: 'usage', type: 'FIELD_LIST', title: 'How to Use', order: 1,
             fields: ['usage_instruction'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Ingredients', order: 2,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Safety & Compliance', order: 4,
             fields: ['bsti_approved', 'made_in_bangladesh', 'shelf_life', 'country_of_origin'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 5,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- MEDICINE template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Medicine & Health', 'medicine',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, item_form: true, usage_instruction: true,
         description: true, shelf_life: true, country_of_origin: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         customer_care_details: true, bsti_approved: true, vat_applicable: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Information', order: 0,
             fields: ['brand', 'key_features', 'item_form', 'quantity_unit', 'shelf_life'] },
           { key: 'usage', type: 'FIELD_LIST', title: 'Dosage & Usage', order: 1,
             fields: ['usage_instruction'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Composition', order: 2,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance', order: 4,
             fields: ['bsti_approved', 'country_of_origin', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Manufacturer & Seller', order: 5,
             fields: ['manufacturer_info', 'seller_info', 'customer_care_details', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- FASHION template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Fashion & Apparel', 'fashion',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         material_type_free: true, description: true, country_of_origin: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         vat_applicable: true, made_in_bangladesh: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, gallery: true,
         variant_attributes: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 0,
             fields: ['brand', 'key_features', 'material_type_free', 'variant_attributes', 'country_of_origin'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 1,
             fields: ['description'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 2,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- BABY template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Baby & Kids', 'baby',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, is_hypoallergenic: true, usage_instruction: true,
         description: true, shelf_life: true, country_of_origin: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         bsti_approved: true, vat_applicable: true, made_in_bangladesh: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 0,
             fields: ['brand', 'key_features', 'is_hypoallergenic', 'quantity_unit', 'shelf_life', 'country_of_origin'] },
           { key: 'usage', type: 'FIELD_LIST', title: 'Usage Instructions', order: 1,
             fields: ['usage_instruction'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Ingredients', order: 2,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Safety & Compliance', order: 4,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 5,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

    // --- CLEANING template ---
    await queryRunner.query(`
      INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Cleaning & Household', 'cleaning',
       '${JSON.stringify({
         category: true, brand: true, tags: true, key_features: true,
         ingredients: true, usage_instruction: true,
         description: true, shelf_life: true, country_of_origin: true,
         packaging_type: true,
         manufacturer_info: true, seller_info: true, disclaimer: true,
         bsti_approved: true, vat_applicable: true, made_in_bangladesh: true,
         average_rating: true, total_reviews: true,
         price: true, compare_at_price: true, quantity_unit: true, gallery: true,
       })}',
       '${JSON.stringify({
         sections: [
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 0,
             fields: ['brand', 'key_features', 'quantity_unit', 'packaging_type', 'country_of_origin'] },
           { key: 'usage', type: 'FIELD_LIST', title: 'How to Use', order: 1,
             fields: ['usage_instruction'] },
           { key: 'ingredients', type: 'FIELD_LIST', title: 'Ingredients', order: 2,
             fields: ['ingredients'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance', order: 4,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 5,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "product_related_products"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "product_custom_attributes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "product_display_configs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "product_type_templates"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "field_definitions"`);
  }
}
