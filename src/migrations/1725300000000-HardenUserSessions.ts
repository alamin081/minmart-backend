import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * HardenUserSessions — B1 of the authentication programme.
 *
 * Design: code-base-audit/Docs/Production-Readiness/Authentication/
 *   04-DATABASE-SESSION-DESIGN.md §2, §3.4.
 *
 * Adds nine columns to user_sessions for token families, atomic
 * rotation, reuse detection, an absolute lifetime and the lazy
 * bcrypt → SHA-256 upgrade:
 *
 *   token_family_id      uuid          NOT NULL (backfilled = id)
 *   previous_token_hash  char(64)      NULL
 *   last_rotated_at      timestamptz   NULL
 *   absolute_expires_at  timestamptz   NOT NULL (backfilled = created_at + 30 days)
 *   revoked_at           timestamptz   NULL     (backfilled from is_active = false)
 *   revocation_reason    enum          NULL
 *   device_type          enum          NOT NULL DEFAULT 'web'
 *   app_version          varchar(32)   NULL
 *   token_hash_alg       varchar(10)   NOT NULL DEFAULT 'bcrypt', CHECK in (bcrypt, sha256)
 *
 * IDEMPOTENT, and safe in both states the table can be in:
 *
 *   - table absent (a fresh database): no migration has ever created
 *     user_sessions — it was produced by synchronize — so it is created
 *     here first with exactly the nine columns, constraint names and
 *     index names synchronize gave it. The new columns are then added
 *     by the same ADD COLUMN statements as below, so both paths end in
 *     one identical schema rather than two hand-kept copies of it.
 *   - table present (every existing database): CREATE TABLE is a no-op
 *     and every following statement is guarded by IF NOT EXISTS.
 *
 * NO LOGOUT. Existing rows keep token_hash_alg = 'bcrypt' and continue
 * to validate; each upgrades to sha256 on its first refresh. The
 * pre-B1 image keeps working against the new schema (see step 5), so
 * the order "migrate, then replace the image" is safe, and so is a
 * rollback of the image.
 * `is_active` is kept and stays correct — every revoke path writes both
 * it and revoked_at — so the previous image still works on rollback.
 * Dropping is_active is a separate, later migration (design §2.4,
 * phase 3).
 *
 * Absolute lifetime backfill uses 30 days, the web value: every
 * session that exists today is a web session. At the time of writing
 * the oldest live session is five days old, so no live session is
 * pushed past its ceiling by this backfill.
 */
export class HardenUserSessions1725300000000 implements MigrationInterface {
  name = 'HardenUserSessions1725300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1. The table, for a database that has never had it ─────────
    // Same shape, defaults and object names as the synchronize-created
    // table in the dev database, so a fresh database does not drift
    // from an existing one.
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_sessions" (
        "id"                 uuid                   NOT NULL DEFAULT uuid_generate_v4(),
        "user_id"            integer                NOT NULL,
        "refresh_token_hash" character varying      NOT NULL,
        "device_info"        character varying(255),
        "ip_address"         character varying(45),
        "expires_at"         TIMESTAMP              NOT NULL,
        "last_active_at"     TIMESTAMP,
        "is_active"          boolean                NOT NULL DEFAULT true,
        "created_at"         TIMESTAMP              NOT NULL DEFAULT now(),
        CONSTRAINT "PK_e93e031a5fed190d4789b6bfd83" PRIMARY KEY ("id"),
        CONSTRAINT "FK_e9658e959c490b0a634dfc54783" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_e9658e959c490b0a634dfc5478" ON "user_sessions" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_dbc81ff542b1b3366bae195f2a" ON "user_sessions" ("expires_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_0c30b2278a5d31e23fcaee4887" ON "user_sessions" ("is_active")`,
    );

    // ── 2. Enum types ───────────────────────────────────────────────
    // to_regtype() resolves through search_path, so the check is
    // schema-aware rather than matching a same-named type elsewhere.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regtype('session_revocation_reason') IS NULL THEN
          CREATE TYPE "session_revocation_reason" AS ENUM (
            'USER_LOGOUT', 'USER_LOGOUT_ALL', 'PASSWORD_CHANGED', 'PASSWORD_RESET',
            'ACCOUNT_SUSPENDED', 'ROLE_CHANGED', 'ADMIN_REVOKED', 'SESSION_LIMIT',
            'REUSE_DETECTED', 'EXPIRED'
          );
        END IF;
        IF to_regtype('session_device_type') IS NULL THEN
          CREATE TYPE "session_device_type" AS ENUM ('web', 'android', 'ios');
        END IF;
      END
      $$
    `);

    // ── 3. New columns ──────────────────────────────────────────────
    // The two NOT NULL columns without a default are added nullable,
    // backfilled, then tightened in step 5.
    await queryRunner.query(`
      ALTER TABLE "user_sessions"
        ADD COLUMN IF NOT EXISTS "token_family_id"     uuid,
        ADD COLUMN IF NOT EXISTS "previous_token_hash" character(64),
        ADD COLUMN IF NOT EXISTS "last_rotated_at"     TIMESTAMP WITH TIME ZONE,
        ADD COLUMN IF NOT EXISTS "absolute_expires_at" TIMESTAMP WITH TIME ZONE,
        ADD COLUMN IF NOT EXISTS "revoked_at"          TIMESTAMP WITH TIME ZONE,
        ADD COLUMN IF NOT EXISTS "revocation_reason"   "session_revocation_reason",
        ADD COLUMN IF NOT EXISTS "device_type"         "session_device_type" NOT NULL DEFAULT 'web',
        ADD COLUMN IF NOT EXISTS "app_version"         character varying(32),
        ADD COLUMN IF NOT EXISTS "token_hash_alg"      character varying(10) NOT NULL DEFAULT 'bcrypt'
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
           WHERE conname = 'CHK_user_sessions_token_hash_alg'
             AND conrelid = '"user_sessions"'::regclass
        ) THEN
          ALTER TABLE "user_sessions"
            ADD CONSTRAINT "CHK_user_sessions_token_hash_alg"
            CHECK ("token_hash_alg" IN ('bcrypt', 'sha256'));
        END IF;
      END
      $$
    `);

    // ── 4. Backfill ─────────────────────────────────────────────────
    // created_at / last_active_at are naive TIMESTAMPs written in the
    // database's own clock (TimeZone = UTC). ::timestamptz reads them in
    // the session TimeZone, which is that same clock.

    // Each pre-existing session is its own family.
    await queryRunner.query(
      `UPDATE "user_sessions" SET "token_family_id" = "id" WHERE "token_family_id" IS NULL`,
    );
    await queryRunner.query(`
      UPDATE "user_sessions"
         SET "absolute_expires_at" = ("created_at" + interval '30 days')::timestamptz
       WHERE "absolute_expires_at" IS NULL
    `);
    // An inactive session is one revoked at an unknown time; the last
    // sign of life is the best available answer. The reason stays NULL
    // rather than guessing one.
    await queryRunner.query(`
      UPDATE "user_sessions"
         SET "revoked_at" = COALESCE("last_active_at", "created_at")::timestamptz
       WHERE "is_active" = false AND "revoked_at" IS NULL
    `);

    // ── 5. Tighten ──────────────────────────────────────────────────
    // Defaults are set only now, AFTER the backfill: set at ADD COLUMN
    // time they would have filled existing rows with a random family
    // and a ceiling counted from today instead of from created_at.
    //
    // They exist for the image that predates B1. Its entity knows none
    // of these columns, so its login INSERT omits them; without a
    // default that INSERT fails NOT NULL and nobody can sign in until
    // the image is replaced — and a rollback would break login the same
    // way. With them, its rows land correctly: their own family, the web
    // ceiling, and token_hash_alg 'bcrypt', which is what it writes.
    // New code always sets both explicitly.
    await queryRunner.query(
      `ALTER TABLE "user_sessions" ALTER COLUMN "token_family_id" SET DEFAULT uuid_generate_v4()`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_sessions" ALTER COLUMN "token_family_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_sessions" ALTER COLUMN "absolute_expires_at" SET DEFAULT (now() + interval '30 days')`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_sessions" ALTER COLUMN "absolute_expires_at" SET NOT NULL`,
    );

    // ── 6. Indexes ──────────────────────────────────────────────────
    // Partial on revoked_at IS NULL: every hot query filters on it and
    // revoked rows are dead weight. Declared on the entity as well.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_user_sessions_family" ON "user_sessions" ("token_family_id")`,
    );
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_user_sessions_user_live"
        ON "user_sessions" ("user_id") WHERE "revoked_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_user_sessions_cleanup"
        ON "user_sessions" ("expires_at") WHERE "revoked_at" IS NULL
    `);
  }

  /**
   * Removes only what up() added. It does NOT drop user_sessions: the
   * table predates this migration, and dropping it would destroy every
   * live session.
   *
   * Sessions that up()'s code has already upgraded to sha256 cannot be
   * validated by the previous image, which only knows bcrypt; those
   * users sign in again after a revert. Revocations are not lost —
   * is_active was written alongside revoked_at throughout.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_sessions_cleanup"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_sessions_user_live"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_sessions_family"`);
    await queryRunner.query(
      `ALTER TABLE "user_sessions" DROP CONSTRAINT IF EXISTS "CHK_user_sessions_token_hash_alg"`,
    );
    await queryRunner.query(`
      ALTER TABLE "user_sessions"
        DROP COLUMN IF EXISTS "token_hash_alg",
        DROP COLUMN IF EXISTS "app_version",
        DROP COLUMN IF EXISTS "device_type",
        DROP COLUMN IF EXISTS "revocation_reason",
        DROP COLUMN IF EXISTS "revoked_at",
        DROP COLUMN IF EXISTS "absolute_expires_at",
        DROP COLUMN IF EXISTS "last_rotated_at",
        DROP COLUMN IF EXISTS "previous_token_hash",
        DROP COLUMN IF EXISTS "token_family_id"
    `);
    await queryRunner.query(`DROP TYPE IF EXISTS "session_device_type"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "session_revocation_reason"`);
  }
}
