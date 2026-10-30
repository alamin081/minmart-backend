import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds an index on orders.created_at.
 *
 * Justification — EXPLAIN (ANALYZE, BUFFERS) on 50,000 synthetic orders
 * and 30,000 payments (inserted and rolled back, never committed):
 *
 *   Orders list, page 1, default sort (created_at DESC)
 *     before: Seq Scan on orders + top-N heapsort  → 28.9 ms
 *     after:  Index Scan Backward using this index →  0.281 ms  (~100x)
 *
 *   Orders list filtered by payment_status = SUCCESS
 *     before: Seq Scan + hash join + sort          → 18.0 ms
 *     after:  Index Scan + nested loop             →  0.317 ms   (~57x)
 *
 * The index is ascending, matching the @Index() on Order.created_at.
 * Postgres serves ORDER BY created_at DESC from it with a backward
 * scan, measured as fast as an explicitly DESC index, so the entity
 * decorator and this migration describe the same object and cannot
 * drift.
 *
 * created_at DESC is the default sort of OrdersService.findAll(), so
 * every unfiltered page hit this sort. The payment side needs no new
 * index: the join already resolves through the existing UNIQUE
 * constraint REL_b2f7b823a21562eeca20e72b00 on payments.order_id.
 *
 * Not helped by this index: payment_status = NONE, which is an
 * anti-join (payment.id IS NULL) and must examine every payments row
 * regardless. Measured at 22.9 ms; left as is rather than adding an
 * index that the plan does not use.
 *
 * Production note: plain CREATE INDEX takes an ACCESS EXCLUSIVE lock on
 * orders for the duration of the build. The orders table is small today
 * (4 rows), so this is instantaneous. On a large table, run
 * `CREATE INDEX CONCURRENTLY` by hand outside a transaction instead —
 * TypeORM wraps migrations in a transaction, where CONCURRENTLY is not
 * permitted.
 */
export class AddOrdersCreatedAtIndex1725200000000 implements MigrationInterface {
  name = 'AddOrdersCreatedAtIndex1725200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_orders_created_at" ON "orders" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_orders_created_at"`);
  }
}
