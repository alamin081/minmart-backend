import { MigrationInterface, QueryRunner } from 'typeorm';

export class CleanupOrphanCollectionProducts1725000000000 implements MigrationInterface {
  name = 'CleanupOrphanCollectionProducts1725000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Remove collection_products rows where the referenced product
    // has been soft-deleted (deleted_at IS NOT NULL) or no longer exists.
    await queryRunner.query(`
      DELETE FROM "collection_products"
      WHERE "product_id" IN (
        SELECT cp."product_id"
        FROM "collection_products" cp
        LEFT JOIN "products" p ON p."id" = cp."product_id"
        WHERE p."id" IS NULL
           OR p."deleted_at" IS NOT NULL
      )
    `);
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
    // Irreversible: deleted orphan rows cannot be restored.
    // This is a data cleanup migration; no rollback is possible.
  }
}
