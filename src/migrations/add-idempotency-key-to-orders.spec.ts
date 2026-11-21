import { AddIdempotencyKeyToOrders1725600000000 } from './1725600000000-AddIdempotencyKeyToOrders';

describe('AddIdempotencyKeyToOrders1725600000000 migration', () => {
  it('adds nullable idempotency_key column and partial unique index idempotently in up()', async () => {
    const queries: string[] = [];
    const runner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    };

    const migration = new AddIdempotencyKeyToOrders1725600000000();
    await migration.up(runner as never);

    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key"');
    expect(queries[1]).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "UQ_orders_user_idempotency_key"');
    expect(queries[1]).toContain('WHERE "idempotency_key" IS NOT NULL');
  });

  it('drops index and column cleanly in down()', async () => {
    const queries: string[] = [];
    const runner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    };

    const migration = new AddIdempotencyKeyToOrders1725600000000();
    await migration.down(runner as never);

    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('DROP INDEX IF EXISTS "UQ_orders_user_idempotency_key"');
    expect(queries[1]).toContain('ALTER TABLE "orders" DROP COLUMN IF EXISTS "idempotency_key"');
  });
});
