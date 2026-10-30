import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B5b — users.must_change_password (05 §2.5, GAP-04 interim).
 *
 * Set by an admin-assisted password reset; cleared when the user sets
 * their own password. While true, every authenticated route except a
 * short allow-list answers 403 PASSWORD_CHANGE_REQUIRED.
 *
 * NOT NULL DEFAULT false: every existing user gets false, so nobody is
 * affected by the migration itself. On PostgreSQL 11+ adding a column
 * with a constant default is a catalogue-only change — no table rewrite,
 * no long lock.
 *
 * Idempotent both ways (IF [NOT] EXISTS). down() removes only this
 * column. Deploy order: run this BEFORE the B5b code — the User entity
 * selects the column.
 */
export class AddMustChangePassword1725400000000 implements MigrationInterface {
  name = 'AddMustChangePassword1725400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "must_change_password"`);
  }
}
