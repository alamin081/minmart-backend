import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drop legacy image_data (bytea) columns from product_images,
 * category_images, collections, and promo_banners.
 *
 * PRECONDITION: in every table that still HAS the column, all rows must
 * have image_data = NULL — i.e. the move to StorageService/MediaAsset
 * must be complete. The precondition is enforced per table, and a table
 * whose column is already gone is skipped rather than treated as an
 * error.
 *
 * Why the column may already be absent: development runs with TypeORM
 * synchronize enabled, and the entities stopped declaring image_data
 * before this migration was executed. Synchronize therefore dropped the
 * columns ahead of the ledger. An earlier version of this migration
 * queried `image_data` unconditionally, so on such a database it failed
 * with `column "image_data" does not exist` instead of completing — and
 * because migrations run in a single transaction, that failure blocked
 * every other pending migration. Checking information_schema first
 * makes the migration idempotent and safe to run against a database in
 * either state.
 *
 * IRREVERSIBLE. down() recreates the four columns, but they come back
 * EMPTY: dropping a column discards its data, and nothing in this
 * migration copies the bytes anywhere first. Reverting therefore
 * restores the shape of the schema and none of its contents. The only
 * route back to the original binary data is a database backup taken
 * before up() ran.
 */
export class DropLegacyImageDataColumns1722800000000 implements MigrationInterface {
  name = 'DropLegacyImageDataColumns1722800000000';

  private static readonly TABLES = [
    'product_images',
    'category_images',
    'collections',
    'promo_banners',
  ];

  /** True when the table still carries an image_data column. */
  private async hasImageDataColumn(
    queryRunner: QueryRunner,
    table: string,
  ): Promise<boolean> {
    const rows: Array<{ exists: boolean }> = await queryRunner.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = $1
           AND column_name = 'image_data'
       ) AS exists`,
      [table],
    );

    return rows[0]?.exists === true;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const present: string[] = [];

    // Pass 1 — decide, and refuse before changing anything.
    //
    // Every table is checked before any column is dropped, so a table
    // that still holds data aborts the migration while the schema is
    // still untouched. A table whose column is already gone needs no
    // check and no drop: there is nothing left to lose there.
    for (const table of DropLegacyImageDataColumns1722800000000.TABLES) {
      if (!(await this.hasImageDataColumn(queryRunner, table))) {
        // Already dropped (by a previous run, or by synchronize).
        continue;
      }

      present.push(table);

      const rows: Array<{ count: string }> = await queryRunner.query(
        `SELECT count(*) as count FROM "${table}" WHERE "image_data" IS NOT NULL`,
      );
      const remaining = parseInt(rows[0]?.count ?? '0', 10);

      if (remaining > 0) {
        throw new Error(
          `ABORT: ${table} still has ${remaining} rows with non-null image_data. ` +
            `Dropping the column would destroy that data permanently. ` +
            `Run the migration script (npm run migrate:storage -- --dry-run=false) first, ` +
            `then re-run this migration.`,
        );
      }
    }

    // Pass 2 — act. Reached only when every remaining column is empty.
    for (const table of present) {
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "image_data"`);
    }
  }

  /**
   * Recreate the four columns — EMPTY.
   *
   * This is a structural rollback only. The binary data that lived in
   * these columns is not recoverable from here under any circumstances;
   * `DROP COLUMN` discarded it, and up() keeps no copy. Anyone relying
   * on this method to get images back needs a pre-migration backup
   * instead.
   *
   * IF NOT EXISTS keeps the revert idempotent, so it is safe to run
   * against a database where some of the columns were never dropped.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of DropLegacyImageDataColumns1722800000000.TABLES) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "image_data" BYTEA`,
      );
    }
  }
}
