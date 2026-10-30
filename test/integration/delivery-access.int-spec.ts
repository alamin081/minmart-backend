/**
 * ============================================================
 * DeliveryAccessService against real PostgreSQL
 * ============================================================
 *
 * Run:  npm run test:integration
 *
 * The unit and e2e suites stub the SQL round-trip. This runs the two
 * real queries — forDelivery (JOIN) and forOrder (LEFT JOIN) — on a
 * throwaway database and checks the decisions built on their rows.
 *
 * Uses the throwaway database MIN_MART_TEST in the Docker cluster,
 * created in beforeAll and dropped in afterAll, with the same guards as
 * sessions-rotation.int-spec.ts. Suites run in band, one at a time.
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

import {
  DeliveryAccessService,
  canSeeDelivery,
  canWriteLocation,
  isLiveDelivery,
} from '../../src/delivery/delivery-access.service';
import { Role } from '../../src/common/enums/role.enum';
import { DeliveryStatus } from '../../src/common/enums/delivery-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';

dotenv.config();

const TEST_DB = 'MIN_MART_TEST';
const HOST = process.env.DB_HOST ?? '';
const PORT = Number(process.env.DB_PORT);

if (!['localhost', '127.0.0.1'].includes(HOST) || PORT !== 5433) {
  throw new Error(
    `Integration tests run only against the Docker cluster on localhost:5433 (got ${HOST}:${PORT}).`,
  );
}
if (process.env.DB_DATABASE === TEST_DB) {
  throw new Error(`DB_DATABASE must not be ${TEST_DB}; the test database is created and dropped here.`);
}

const credentials = {
  type: 'postgres' as const,
  host: HOST,
  port: PORT,
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
};

let admin: DataSource;
let ds: DataSource;
let svc: DeliveryAccessService;

const OWNER = 1;
const STRANGER = 2;
const AGENT = 7;
const OTHER_AGENT = 8;

/** Insert an order (and optionally its delivery); returns their ids. */
async function seed(o: {
  ownerId: number | null;
  orderStatus: OrderStatus;
  delivery?: { agentId: number | null; status: DeliveryStatus };
}): Promise<{ orderId: number; deliveryId: number | null }> {
  const [{ id: orderId }] = await ds.query(
    `INSERT INTO "orders" ("user_id", "status") VALUES ($1, $2) RETURNING "id"`,
    [o.ownerId, o.orderStatus],
  );
  if (!o.delivery) return { orderId, deliveryId: null };
  const [{ id: deliveryId }] = await ds.query(
    `INSERT INTO "deliveries" ("order_id", "agent_id", "status") VALUES ($1, $2, $3) RETURNING "id"`,
    [orderId, o.delivery.agentId, o.delivery.status],
  );
  return { orderId, deliveryId };
}

beforeAll(async () => {
  admin = new DataSource({ ...credentials, database: 'postgres' });
  await admin.initialize();
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  ds = new DataSource({ ...credentials, database: TEST_DB, logging: false });
  await ds.initialize();
  // Only the columns the access queries read, with the same names and
  // the same enum labels as the real schema.
  await ds.query(`
    CREATE TYPE "orders_status_enum" AS ENUM
      ('PENDING','CONFIRMED','PROCESSING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')`);
  await ds.query(`
    CREATE TYPE "deliveries_status_enum" AS ENUM
      ('ASSIGNED','ACCEPTED','PICKED_UP','IN_TRANSIT','DELIVERED')`);
  await ds.query(`CREATE TABLE "users" ("id" SERIAL PRIMARY KEY)`);
  await ds.query(`INSERT INTO "users" ("id") VALUES (1), (2), (7), (8)`);
  await ds.query(`
    CREATE TABLE "orders" (
      "id" SERIAL PRIMARY KEY,
      "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
      "status" "orders_status_enum" NOT NULL DEFAULT 'PENDING')`);
  await ds.query(`
    CREATE TABLE "deliveries" (
      "id" SERIAL PRIMARY KEY,
      "order_id" integer REFERENCES "orders"("id") ON DELETE CASCADE,
      "agent_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
      "status" "deliveries_status_enum" NOT NULL DEFAULT 'ASSIGNED')`);

  // The service only ever calls .query on its repository.
  svc = new DeliveryAccessService({ query: (sql: string, p: unknown[]) => ds.query(sql, p) } as never);
});

afterAll(async () => {
  if (ds?.isInitialized) await ds.destroy();
  if (admin?.isInitialized) {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    await admin.destroy();
  }
});

beforeEach(async () => {
  await ds.query(`TRUNCATE "deliveries", "orders" RESTART IDENTITY CASCADE`);
});

describe('forDelivery', () => {
  it('reads owner, agent and both statuses from the joined rows', async () => {
    const { orderId, deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.OUT_FOR_DELIVERY,
      delivery: { agentId: AGENT, status: DeliveryStatus.IN_TRANSIT },
    });

    await expect(svc.forDelivery(deliveryId as number)).resolves.toEqual({
      deliveryId,
      orderId,
      ownerId: OWNER,
      agentId: AGENT,
      deliveryStatus: DeliveryStatus.IN_TRANSIT,
      orderStatus: OrderStatus.OUT_FOR_DELIVERY,
    });
  });

  it('is null for a delivery that does not exist', async () => {
    await expect(svc.forDelivery(999)).resolves.toBeNull();
  });

  it('the full decision on real rows: owner/agent see and the agent writes; others do neither', async () => {
    const { deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.OUT_FOR_DELIVERY,
      delivery: { agentId: AGENT, status: DeliveryStatus.PICKED_UP },
    });
    const ctx = await svc.forDelivery(deliveryId as number);
    if (!ctx) throw new Error('expected a context');

    expect(canSeeDelivery({ sub: OWNER, role: Role.USER }, ctx)).toBe(true);
    expect(canSeeDelivery({ sub: STRANGER, role: Role.USER }, ctx)).toBe(false);
    expect(canSeeDelivery({ sub: OTHER_AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(false);
    expect(isLiveDelivery(ctx)).toBe(true);
    expect(canWriteLocation({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(true);
    expect(canWriteLocation({ sub: OTHER_AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(false);
  });

  it('a delivery of a cancelled order is not live and cannot be written to', async () => {
    const { deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.CANCELLED,
      delivery: { agentId: AGENT, status: DeliveryStatus.ASSIGNED },
    });
    const ctx = await svc.forDelivery(deliveryId as number);
    if (!ctx) throw new Error('expected a context');

    expect(isLiveDelivery(ctx)).toBe(false);
    expect(canWriteLocation({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(false);
    expect(canSeeDelivery({ sub: OWNER, role: Role.USER }, ctx)).toBe(true); // history stays visible
  });

  it('after the owner account is deleted (user_id SET NULL), only staff and the agent see it', async () => {
    const { deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.OUT_FOR_DELIVERY,
      delivery: { agentId: AGENT, status: DeliveryStatus.IN_TRANSIT },
    });
    await ds.query(`UPDATE "orders" SET "user_id" = NULL`);
    const ctx = await svc.forDelivery(deliveryId as number);
    if (!ctx) throw new Error('expected a context');

    expect(ctx.ownerId).toBeNull();
    expect(canSeeDelivery({ sub: OWNER, role: Role.USER }, ctx)).toBe(false);
    expect(canSeeDelivery({ sub: 50, role: Role.ADMIN }, ctx)).toBe(true);
    expect(canSeeDelivery({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(true);
  });

  it('an unassigned delivery (agent removed) is writable by no agent', async () => {
    const { deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.PROCESSING,
      delivery: { agentId: null, status: DeliveryStatus.ASSIGNED },
    });
    const ctx = await svc.forDelivery(deliveryId as number);
    if (!ctx) throw new Error('expected a context');

    expect(ctx.agentId).toBeNull();
    expect(canWriteLocation({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(false);
  });
});

describe('forOrder', () => {
  it('finds an order that has a delivery', async () => {
    const { orderId, deliveryId } = await seed({
      ownerId: OWNER,
      orderStatus: OrderStatus.OUT_FOR_DELIVERY,
      delivery: { agentId: AGENT, status: DeliveryStatus.ACCEPTED },
    });

    await expect(svc.forOrder(orderId)).resolves.toMatchObject({
      orderId,
      deliveryId,
      ownerId: OWNER,
      agentId: AGENT,
      deliveryStatus: DeliveryStatus.ACCEPTED,
    });
  });

  it('finds an order with no delivery yet: delivery fields are null, nothing is live', async () => {
    const { orderId } = await seed({ ownerId: OWNER, orderStatus: OrderStatus.PENDING });
    const ctx = await svc.forOrder(orderId);
    if (!ctx) throw new Error('expected a context');

    expect(ctx).toMatchObject({ orderId, deliveryId: null, agentId: null, deliveryStatus: null });
    expect(isLiveDelivery(ctx)).toBe(false);
    expect(canSeeDelivery({ sub: OWNER, role: Role.USER }, ctx)).toBe(true);
    expect(canSeeDelivery({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx)).toBe(false);
  });

  it('is null for an order that does not exist', async () => {
    await expect(svc.forOrder(999)).resolves.toBeNull();
  });
});
