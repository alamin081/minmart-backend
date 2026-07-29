import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class ProductDisplaySeederService implements OnModuleInit {
  private readonly logger = new Logger(ProductDisplaySeederService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    await this.seed();
  }

  async seed() {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    this.logger.log('Seeding Product Display field definitions and templates...');
    
    await queryRunner.startTransaction();
    try {
      await queryRunner.query(`INSERT INTO "field_definitions" ("field_key", "label", "data_type", "source", "applicable_product_types", "is_system") VALUES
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
      ('downloadable_file',     'Downloadable File',     'URL',             'CUSTOM_ATTRIBUTE', NULL, false) ON CONFLICT ("field_key") DO NOTHING;`);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Default Template', 'default',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['packaging_type', 'variant_attributes'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance & Legal', order: 5,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 6,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 7,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 8,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Food & Grocery', 'food',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['packaging_type', 'shelf_life'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Ingredients', order: 5,
             fields: ['ingredients'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Certifications', order: 6,
             fields: ['halal_certified', 'bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Beverages', 'beverage',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['packaging_type', 'shelf_life'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Ingredients', order: 5,
             fields: ['ingredients'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Certifications', order: 6,
             fields: ['halal_certified', 'bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Electronics', 'electronics',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Highlights', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Key Specifications', order: 4,
             fields: ['model_name', 'variant_attributes'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance & Certification', order: 5,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Support', order: 6,
             fields: ['manufacturer_info', 'seller_info', 'customer_care_details', 'disclaimer'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 7,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 8,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Cosmetics & Beauty', 'cosmetics',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['fragrance', 'item_form', 'shelf_life'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Ingredients & Usage', order: 5,
             fields: ['ingredients', 'usage_instruction', 'is_hypoallergenic'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Safety & Compliance', order: 6,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Medicine & Health', 'medicine',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Information', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['item_form', 'shelf_life'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Composition & Dosage', order: 5,
             fields: ['ingredients', 'usage_instruction'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance', order: 6,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Manufacturer & Seller', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'customer_care_details', 'disclaimer'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Fashion & Apparel', 'fashion',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['material_type_free', 'variant_attributes'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance', order: 5,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 6,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 7,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 8,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'rating', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Baby & Kids', 'baby',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['shelf_life'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Ingredients & Usage', order: 5,
             fields: ['ingredients', 'usage_instruction', 'is_hypoallergenic'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Safety & Compliance', order: 6,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);

      await queryRunner.query(`INSERT INTO "product_type_templates" ("name", "product_type", "visible_fields", "layout_config", "card_config") VALUES
      ('Cleaning & Household', 'cleaning',
       '{}',
       '${JSON.stringify({
         sections: [
           { key: 'media', type: 'FIELD_LIST', title: 'Media', order: 0,
             fields: ['gallery'] },
           { key: 'highlights', type: 'FIELD_LIST', title: 'Product Details', order: 1,
             fields: ['brand', 'key_features', 'quantity_unit', 'country_of_origin'] },
           { key: 'pricing', type: 'FIELD_LIST', title: 'Pricing', order: 2,
             fields: ['price', 'compare_at_price'] },
           { key: 'description', type: 'FIELD_LIST', title: 'Description', order: 3,
             fields: ['description'] },
           { key: 'specifications', type: 'FIELD_LIST', title: 'Specifications', order: 4,
             fields: ['packaging_type'] },
           { key: 'ingredients_usage', type: 'FIELD_LIST', title: 'Ingredients & Usage', order: 5,
             fields: ['ingredients', 'usage_instruction'] },
           { key: 'compliance', type: 'FIELD_LIST', title: 'Compliance', order: 6,
             fields: ['bsti_approved', 'made_in_bangladesh', 'vat_applicable'] },
           { key: 'seller', type: 'FIELD_LIST', title: 'Seller & Manufacturer', order: 7,
             fields: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'] },
           { key: 'reviews', type: 'FIELD_LIST', title: 'Ratings & Reviews', order: 8,
             fields: ['average_rating', 'total_reviews'] },
           { key: 'additional', type: 'FIELD_LIST', title: 'Additional Information', order: 9,
             fields: ['category', 'tags', 'product_type', 'barcode'] },
         ]
       })}',
       '${JSON.stringify({
         show: ['image', 'name', 'price', 'compare_at_price', 'discount_badge', 'category', 'variant_selector', 'stock_status']
       })}'
      ) ON CONFLICT ("product_type") DO NOTHING;
    `);
      
      await queryRunner.commitTransaction();
      this.logger.log('Product Display seeding completed.');
    } catch (error: any) {
      await queryRunner.rollbackTransaction();

      // Error Classification
      const UNIQUE_VIOLATION = '23505';
      const UNDEFINED_TABLE = '42P01';
      const UNDEFINED_COLUMN = '42703';

      // 1. Non-Critical Errors (Should not stop startup)
      if (error.code === UNIQUE_VIOLATION) {
        this.logger.warn('Duplicate seed data detected. Skipping insertion.');
        return; // Safe to continue application startup
      }

      // 2. Critical Errors (Schema, Connection, Transaction)
      this.logger.error(`Critical Seeder Failure [Code: ${error.code || 'UNKNOWN'}]: ${error.message}`);
      if (error.code === UNDEFINED_TABLE || error.code === UNDEFINED_COLUMN) {
        this.logger.error('Schema Error: Table or Column is missing. Please check your migrations.');
      }
      
      // Throw error to abort application startup
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
