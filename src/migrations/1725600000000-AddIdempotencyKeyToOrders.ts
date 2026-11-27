import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Wave 2 — add nullable orders.idempotency_key + partial unique index.
 *
 * Redis A handles fast in-flight locking and 24-hour response replay for
 * `Idempotency-Key` headers on POST /api/v1/orders. This database index
 * provides the durable PostgreSQL backstop so duplicate orders remain
 * impossible even across a Redis restart or outage.
 *
 * Deploy order (AGENTS.md Database Safety #8):
 *   1. Run `npm run migration:run` (owner-approved) to create the nullable
 *      column + partial unique index (zero downtime, existing rows unaffected).
 *   2. Optionally map `idempotency_key` onto the Order entity once the column
 *      exists in all target databases.
 *
 * Idempotent both ways (IF [NOT] EXISTS).
 */
export class AddIdempotencyKeyToOrders1725600000000 implements MigrationInterface {
  name = 'AddIdempotencyKeyToOrders1725600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key" character varying(128)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_orders_user_idempotency_key" ON "orders" ("user_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_orders_user_idempotency_key"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN IF EXISTS "idempotency_key"`);
  }
}
