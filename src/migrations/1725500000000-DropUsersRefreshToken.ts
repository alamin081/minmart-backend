import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B8 (AUTH-3) — drop users.refresh_token.
 *
 * Since B2 the column was never written with a token: refresh tokens live
 * only as hashes on user_sessions, and the column only served the legacy
 * (sid-less) refresh path, which LEGACY_TOKEN_SUNSET_AT retired on
 * 2026-11-06. AUTH-3 removed every reader and writer (entity, users and
 * auth services, admin reset) before this migration.
 *
 * Deploy order: the AUTH-3 code first, or together. Code from before AUTH-3
 * selects the column in UsersService.findByPhone (login) and writes it on
 * logout, so it fails once the column is gone.
 *
 * down() restores the column as nullable varchar without data: the old
 * values were bcrypt hashes of tokens that are retired anyway.
 * Idempotent both ways (IF [NOT] EXISTS).
 */
export class DropUsersRefreshToken1725500000000 implements MigrationInterface {
  name = 'DropUsersRefreshToken1725500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "refresh_token"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "refresh_token" character varying`);
  }
}
