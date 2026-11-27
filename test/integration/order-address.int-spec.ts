/**
 * ============================================================
 * Order Delivery Address — Safe Throwaway PostgreSQL Integration Test
 * ============================================================
 *
 * Uses a THROWAWAY database `MIN_MART_TEST_ORDER_ADDR` on the local Docker
 * PostgreSQL cluster (localhost:5433). Created in beforeAll and dropped in
 * afterAll. Refuses to run against any other host/port or against DB_DATABASE.
 *
 * Verifies against real PostgreSQL:
 *  1. Authenticated Customer A & Customer B isolation
 *  2. Saved Address creation & selection (POST/GET /api/v1/addresses)
 *  3. Order creation with saved address_id (POST /api/v1/orders)
 *  4. Order creation with new manual address (POST /api/v1/orders)
 *  5. Shipping address & phone persistence in PostgreSQL `orders` table
 *  6. Rejection of empty address, invalid phone, and foreign customer address_id
 *  7. Immutable address snapshot after Customer A updates saved address & profile
 *  8. GET /api/v1/orders/:id/invoice returning exact original address snapshot
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as request from 'supertest';
import * as path from 'path';

import { OrdersController } from '../../src/orders/orders.controller';
import { OrdersService } from '../../src/orders/orders.service';
import { InvoiceService } from '../../src/orders/invoice.service';
import { Order } from '../../src/orders/entities/order.entity';
import { OrderItem } from '../../src/orders/entities/order-item.entity';
import { OrderStatusHistory } from '../../src/orders/entities/order-status-history.entity';
import { UserAddressesController } from '../../src/user-addresses/user-addresses.controller';
import { UserAddressesService } from '../../src/user-addresses/user-addresses.service';
import { UserAddress } from '../../src/user-addresses/entities/user-address.entity';
import { User } from '../../src/users/entities/user.entity';
import { Product } from '../../src/products/entities/product.entity';
import { ProductVariant } from '../../src/products/entities/product-variant.entity';
import { ProductImage } from '../../src/product-images/entities/product-image.entity';
import { InventoryService } from '../../src/inventory/inventory.service';
import { CouponsService } from '../../src/coupons/coupons.service';
import { Role } from '../../src/common/enums/role.enum';
import { JwtPayload } from '../../src/common/interfaces/jwt-payload.interface';

dotenv.config();

const TEST_DB = 'MIN_MART_TEST_ORDER_ADDR';
const HOST = process.env.DB_HOST ?? '';
const PORT = Number(process.env.DB_PORT);

if (!['localhost', '127.0.0.1'].includes(HOST) || PORT !== 5433) {
  throw new Error(
    `Integration tests run only against the Docker cluster on localhost:5433 (got ${HOST}:${PORT}).`,
  );
}
if (process.env.DB_DATABASE === TEST_DB) {
  throw new Error(
    `DB_DATABASE must not be ${TEST_DB}; the test database is created and dropped here.`,
  );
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
let app: INestApplication;

let customerAId: number;
let customerBId: number;
let productId: number;
let variantId: number;
let activeUser: JwtPayload;

beforeAll(async () => {
  admin = new DataSource({ ...credentials, database: 'postgres' });
  await admin.initialize();
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  ds = new DataSource({
    ...credentials,
    database: TEST_DB,
    entities: [path.join(__dirname, '../../src/**/*.entity{.ts,.js}')],
    synchronize: true,
    logging: false,
  });
  await ds.initialize();

  // Seed two throwaway customers + one product + one variant
  const userRepo = ds.getRepository(User);
  const custA = await userRepo.save(
    userRepo.create({
      full_name: 'Customer Alpha',
      phone: '01711000001',
      email: 'alpha@example.com',
      password: 'hashed-password-placeholder',
      role: Role.USER,
      address: 'Initial Profile Address',
    }),
  );
  const custB = await userRepo.save(
    userRepo.create({
      full_name: 'Customer Beta',
      phone: '01811000002',
      email: 'beta@example.com',
      password: 'hashed-password-placeholder',
      role: Role.USER,
    }),
  );
  customerAId = custA.id;
  customerBId = custB.id;
  activeUser = { sub: customerAId, phone: custA.phone, role: Role.USER };

  const productRepo = ds.getRepository(Product);
  const prod = await productRepo.save(
    productRepo.create({
      name: 'Test Miniket Rice',
      slug: 'test-miniket-rice',
      status: 'ACTIVE',
    }),
  );
  productId = prod.id;

  const variantRepo = ds.getRepository(ProductVariant);
  const variant = await variantRepo.save(
    variantRepo.create({
      product: prod,
      name: '5 KG',
      sku: 'TEST-RICE-5KG',
      price: 450,
      compare_at_price: 500,
      is_active: true,
      status: 'ACTIVE',
    }),
  );
  variantId = variant.id;

  const moduleRef = await Test.createTestingModule({
    controllers: [OrdersController, UserAddressesController],
    providers: [
      OrdersService,
      InvoiceService,
      UserAddressesService,
      { provide: getDataSourceToken(), useValue: ds },
      { provide: getRepositoryToken(Order), useValue: ds.getRepository(Order) },
      { provide: getRepositoryToken(OrderItem), useValue: ds.getRepository(OrderItem) },
      {
        provide: getRepositoryToken(OrderStatusHistory),
        useValue: ds.getRepository(OrderStatusHistory),
      },
      { provide: getRepositoryToken(Product), useValue: ds.getRepository(Product) },
      { provide: getRepositoryToken(ProductVariant), useValue: ds.getRepository(ProductVariant) },
      { provide: getRepositoryToken(ProductImage), useValue: ds.getRepository(ProductImage) },
      { provide: getRepositoryToken(UserAddress), useValue: ds.getRepository(UserAddress) },
      {
        provide: InventoryService,
        useValue: {
          reserveVariantStock: jest.fn(async () => undefined),
          confirmVariantStock: jest.fn(async () => undefined),
          releaseVariantStock: jest.fn(async () => undefined),
        },
      },
      {
        provide: CouponsService,
        useValue: {
          validate: jest.fn(),
          recordUsage: jest.fn(async () => undefined),
        },
      },
      { provide: EventEmitter2, useValue: { emit: jest.fn() } },
    ],
  }).compile();

  app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  // Inject the authenticated customer for each request
  app.use((req: { user?: JwtPayload }, _res: unknown, next: () => void) => {
    req.user = activeUser;
    next();
  });
  await app.init();
});

afterAll(async () => {
  if (app) await app.close();
  if (ds?.isInitialized) await ds.destroy();
  if (admin?.isInitialized) {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    await admin.destroy();
  }
});

describe('Order Delivery Address — PostgreSQL Integration', () => {
  let savedAddressId: number;
  let savedAddressOrderId: number;

  it('creates and lists a saved address for authenticated Customer A', async () => {
    activeUser = { sub: customerAId, phone: '01711000001', role: Role.USER };

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/addresses')
      .send({
        label: 'Home',
        full_name: 'Customer Alpha',
        phone: '01711000001',
        address_line1: 'House 25, Road 10, Block C',
        area: 'Banani',
        city: 'Dhaka',
        postal_code: '1213',
        is_default: true,
      })
      .expect(201);

    savedAddressId = createRes.body.id;
    expect(savedAddressId).toBeGreaterThan(0);

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/addresses')
      .expect(200);

    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].id).toBe(savedAddressId);
    expect(listRes.body[0].address_line1).toBe('House 25, Road 10, Block C');
  });

  it('creates an order using Customer A saved address_id and persists snapshot in PostgreSQL', async () => {
    activeUser = { sub: customerAId, phone: '01711000001', role: Role.USER };

    const res = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        items: [{ product_id: productId, variant_id: variantId, quantity: 2 }],
        address_id: savedAddressId,
        payment_method: 'COD',
      })
      .expect(201);

    savedAddressOrderId = res.body.id;

    // Verify directly in PostgreSQL orders table
    const [dbOrder] = await ds.query(
      `SELECT "shipping_address", "shipping_phone", "total_amount", "final_amount"
       FROM "orders" WHERE "id" = $1`,
      [savedAddressOrderId],
    );

    expect(dbOrder.shipping_address).toBe(
      'Customer Alpha, House 25, Road 10, Block C, Banani, Dhaka, 1213',
    );
    expect(dbOrder.shipping_phone).toBe('01711000001');
    expect(Number(dbOrder.final_amount)).toBe(900);
  });

  it('creates an order using a brand-new manual delivery address and persists it in PostgreSQL', async () => {
    activeUser = { sub: customerAId, phone: '01711000001', role: Role.USER };

    const res = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        items: [{ product_id: productId, variant_id: variantId, quantity: 1 }],
        shipping_name: 'Nadia Islam',
        shipping_address: 'Flat 6A, House 40, Road 7',
        shipping_area: 'Dhanmondi',
        shipping_city: 'Dhaka',
        shipping_phone: '01911223344',
        shipping_email: 'nadia@example.com',
        payment_method: 'COD',
      })
      .expect(201);

    const [dbOrder] = await ds.query(
      `SELECT "shipping_address", "shipping_phone", "shipping_email"
       FROM "orders" WHERE "id" = $1`,
      [res.body.id],
    );

    expect(dbOrder.shipping_address).toBe(
      'Nadia Islam, Flat 6A, House 40, Road 7, Dhanmondi, Dhaka',
    );
    expect(dbOrder.shipping_phone).toBe('01911223344');
    expect(dbOrder.shipping_email).toBe('nadia@example.com');
  });

  it('rejects empty address and invalid phone with 400 Bad Request', async () => {
    activeUser = { sub: customerAId, phone: '01711000001', role: Role.USER };

    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        items: [{ product_id: productId, variant_id: variantId, quantity: 1 }],
        shipping_address: '   ',
        shipping_phone: '01711000001',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        items: [{ product_id: productId, variant_id: variantId, quantity: 1 }],
        shipping_address: 'House 25, Road 10, Banani, Dhaka',
        shipping_phone: '12345',
      })
      .expect(400);
  });

  it('blocks Customer B from using Customer A saved address_id (404)', async () => {
    activeUser = { sub: customerBId, phone: '01811000002', role: Role.USER };

    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .send({
        items: [{ product_id: productId, variant_id: variantId, quantity: 1 }],
        address_id: savedAddressId,
      })
      .expect(404);

    const [{ count }] = await ds.query(
      `SELECT COUNT(*)::int AS count FROM "orders" WHERE "user_id" = $1`,
      [customerBId],
    );
    expect(count).toBe(0);
  });

  it('keeps historical order and invoice address snapshot immutable after saved address and profile edits', async () => {
    activeUser = { sub: customerAId, phone: '01711000001', role: Role.USER };

    // Edit saved address via PATCH /api/v1/addresses/:id
    await request(app.getHttpServer())
      .patch(`/api/v1/addresses/${savedAddressId}`)
      .send({
        address_line1: 'NEW MOVED HOUSE 999, GULSHAN-1',
        phone: '01699887766',
      })
      .expect(200);

    // Also edit customer profile address directly in users table
    await ds.query(
      `UPDATE "users" SET "address" = 'Changed Profile Address' WHERE "id" = $1`,
      [customerAId],
    );

    // Historical order row in PostgreSQL MUST remain unchanged
    const [dbOrder] = await ds.query(
      `SELECT "shipping_address", "shipping_phone" FROM "orders" WHERE "id" = $1`,
      [savedAddressOrderId],
    );
    expect(dbOrder.shipping_address).toBe(
      'Customer Alpha, House 25, Road 10, Block C, Banani, Dhaka, 1213',
    );
    expect(dbOrder.shipping_phone).toBe('01711000001');

    // Invoice endpoint MUST also return the original snapshot
    const invRes = await request(app.getHttpServer())
      .get(`/api/v1/orders/${savedAddressOrderId}/invoice`)
      .expect(200);

    expect(invRes.body.shipping).toEqual({
      address: 'Customer Alpha, House 25, Road 10, Block C, Banani, Dhaka, 1213',
      phone: '01711000001',
      email: null,
    });
  });
});
