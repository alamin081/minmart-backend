import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCategoryMediaAndSoftDelete1720813200000 implements MigrationInterface {
  name = 'CreateCategoryMediaAndSoftDelete1720813200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create category_images table
    await queryRunner.query(`
      CREATE TABLE "category_images" (
        "id" SERIAL PRIMARY KEY,
        "category_id" INTEGER NOT NULL,
        "image_type" VARCHAR(50) NOT NULL,
        "image_data" BYTEA,
        "image_url" VARCHAR(500),
        "mime_type" VARCHAR(100) NOT NULL DEFAULT 'image/jpeg',
        "file_size" INTEGER NOT NULL DEFAULT 0,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "FK_category_images_category" FOREIGN KEY ("category_id") 
          REFERENCES "categories" ("id") ON DELETE CASCADE
      )
    `);

    // 2. Create composite unique index to enforce one image per slot per category
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_category_image_type" ON "category_images" ("category_id", "image_type")
    `);

    // 3. Drop image_url and banner_image columns from categories table
    // Note: In production environment, we would first copy the existing images/banners data 
    // to category_images table (image_url -> thumbnail, banner_image -> cover_banner).
    // As per instruction, since there is no existing data, we can drop them directly
    // but keep this design note for future records.
    await queryRunner.query(`
      ALTER TABLE "categories" DROP COLUMN "image_url"
    `);
    await queryRunner.query(`
      ALTER TABLE "categories" DROP COLUMN "banner_image"
    `);

    // 4. Add deleted_at column to categories for soft delete
    await queryRunner.query(`
      ALTER TABLE "categories" ADD COLUMN "deleted_at" TIMESTAMP
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. Drop deleted_at column from categories
    await queryRunner.query(`
      ALTER TABLE "categories" DROP COLUMN "deleted_at"
    `);

    // 2. Re-add image_url and banner_image columns to categories table
    await queryRunner.query(`
      ALTER TABLE "categories" ADD COLUMN "image_url" VARCHAR(500)
    `);
    await queryRunner.query(`
      ALTER TABLE "categories" ADD COLUMN "banner_image" VARCHAR(500)
    `);

    // 3. Drop category_images table
    await queryRunner.query(`
      DROP TABLE "category_images"
    `);
  }
}
