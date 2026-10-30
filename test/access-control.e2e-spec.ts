/**
 * ============================================================
 * Access-control integration tests
 * ============================================================
 *
 * Boots the real controllers with the real RolesGuard and the real
 * global ValidationPipe from main.ts. The services are real too, so the
 * ownership decisions under test are the production ones; only the
 * TypeORM repositories and the inventory/coupon collaborators are
 * doubles. No database is touched.
 *
 * Covers:
 *   (a) customer B cannot read customer A's order / invoice / payment
 *   (b) ADMIN can
 *   (c) ?sortBy=id;DROP TABLE users falls back to a safe column
 *   (d) ?limit=1000000 is rejected with 400
 *   (e) customer B cannot cancel customer A's order, and no stock moves
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import * as request from 'supertest';

import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { InvoiceService } from '../src/orders/invoice.service';
import { Order } from '../src/orders/entities/order.entity';
import { OrderItem } from '../src/orders/entities/order-item.entity';
import { OrderStatusHistory } from '../src/orders/entities/order-status-history.entity';
import { Product } from '../src/products/entities/product.entity';
import { ProductVariant } from '../src/products/entities/product-variant.entity';
import { ProductImage } from '../src/product-images/entities/product-image.entity';
import { InventoryService } from '../src/inventory/inventory.service';
import { CouponsService } from '../src/coupons/coupons.service';

import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { Payment } from '../src/payments/entities/payment.entity';

import { Role } from '../src/common/enums/role.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';

// ─── Fixtures ────────────────────────────────────────────────

const CUSTOMER_A: JwtPayload = { sub: 1, phone: '01700000001', role: Role.USER };
const CUSTOMER_B: JwtPayload = { sub: 2, phone: '01700000002', role: Role.USER };
const ADMIN: JwtPayload = { sub: 9, phone: '01700000009', role: Role.ADMIN };

/** Order 100 belongs to customer A. */
const ORDER_ID = 100;

function buildOrder(): Order {
  return {
    id: ORDER_ID,
    order_number: 'ORD-100',
    user: { id: CUSTOMER_A.sub },
    status: OrderStatus.PENDING,
    total_amount: 500,
    discount_amount: 0,
    delivery_charge: 0,
    final_amount: 500,
    shipping_address: '12 Road 3, Dhaka',
    shipping_phone: '01700000001',
    shipping_email: 'a@example.com',
    payment_method: 'COD',
    coupon_code: null,
    notes: null,
    cancelled_reason: null,
    items: [
      {
        id: 1,
        quantity: 2,
        unit_price: 250,
        total_price: 500,
        discount_applied: 0,
        tax_amount: 0,
        product_name: 'Rice 5kg',
        product_slug: 'rice-5kg',
        product_image_url: null,
        variant_name: null,
        variant_sku: 'SKU-1',
        variant_unit: null,
        variant_quantity: null,
        variant_attributes: [],
        variant: { id: 55 },
      },
    ],
    status_history: [],
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
  } as unknown as Order;
}

/** The authenticated user for the request under test. */
let currentUser: JwtPayload;

/** Captures the column handed to .orderBy() so injection can be asserted. */
let capturedOrderBy: string | null = null;

/** Captures every column list passed to .addSelect(). */
let capturedSelects: string[] = [];

/** Captures each [condition, params] pair passed to .andWhere(). */
let capturedWheres: Array<[string, unknown]> = [];

const inventoryService = {
  reserveVariantStock: jest.fn(),
  releaseVariantStock: jest.fn(),
  confirmVariantStock: jest.fn(),
};

function mockQueryBuilder() {
  const qb = {
    leftJoin: jest.fn(() => qb),
    leftJoinAndSelect: jest.fn(() => qb),
    addSelect: jest.fn((cols: string | string[]) => {
      capturedSelects.push(...(Array.isArray(cols) ? cols : [cols]));
      return qb;
    }),
    andWhere: jest.fn((condition: string, params?: unknown) => {
      capturedWheres.push([condition, params]);
      return qb;
    }),
    where: jest.fn(() => qb),
    orderBy: jest.fn((column: string) => {
      capturedOrderBy = column;
      return qb;
    }),
    offset: jest.fn(() => qb),
    limit: jest.fn(() => qb),
    skip: jest.fn(() => qb),
    take: jest.fn(() => qb),
    getManyAndCount: jest.fn(async () => [[], 0]),
  };
  return qb;
}

function repoMock() {
  return {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn(() => mockQueryBuilder()),
  };
}

describe('Access control (orders, invoice, payments)', () => {
  let app: INestApplication;
  let orderRepo: ReturnType<typeof repoMock>;
  let paymentRepo: ReturnType<typeof repoMock>;

  beforeAll(async () => {
    orderRepo = repoMock();
    paymentRepo = repoMock();

    const dataSource = {
      createQueryRunner: jest.fn(() => ({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: { findOne: jest.fn(), create: jest.fn(), save: jest.fn() },
      })),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController, PaymentsController],
      providers: [
        OrdersService,
        InvoiceService,
        PaymentsService,
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(OrderItem), useValue: repoMock() },
        { provide: getRepositoryToken(OrderStatusHistory), useValue: repoMock() },
        { provide: getRepositoryToken(Product), useValue: repoMock() },
        { provide: getRepositoryToken(ProductVariant), useValue: repoMock() },
        { provide: getRepositoryToken(ProductImage), useValue: repoMock() },
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: InventoryService, useValue: inventoryService },
        { provide: CouponsService, useValue: { validate: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    // JwtAuthGuard is a global APP_GUARD in production and is not loaded
    // by this testing module, so authentication is stood in for by the
    // middleware below, which attaches the request's user. The RolesGuard
    // on the controller is the real one and runs against that user.

    app = moduleRef.createNestApplication();

    app.use((req: { user?: JwtPayload }, _res: unknown, next: () => void) => {
      req.user = currentUser;
      next();
    });

    // Identical to main.ts
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );

    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    capturedOrderBy = null;
    capturedSelects = [];
    capturedWheres = [];
    currentUser = CUSTOMER_A;
  });

  // ─── (a) + (b) GET /orders/:id ─────────────────────────────

  describe('GET /orders/:id', () => {
    beforeEach(() => {
      orderRepo.findOne.mockResolvedValue(buildOrder());
    });

    it('lets the owner read their own order', async () => {
      currentUser = CUSTOMER_A;
      const res = await request(app.getHttpServer()).get(`/orders/${ORDER_ID}`).expect(200);
      expect(res.body.id).toBe(ORDER_ID);
    });

    it('hides an order belonging to another customer behind a 404', async () => {
      currentUser = CUSTOMER_B;
      const res = await request(app.getHttpServer()).get(`/orders/${ORDER_ID}`).expect(404);
      // The response must not leak any order detail.
      expect(JSON.stringify(res.body)).not.toContain('ORD-100');
      expect(JSON.stringify(res.body)).not.toContain('Dhaka');
    });

    it('lets an ADMIN read any order', async () => {
      currentUser = ADMIN;
      const res = await request(app.getHttpServer()).get(`/orders/${ORDER_ID}`).expect(200);
      expect(res.body.id).toBe(ORDER_ID);
    });

    it('returns the same 404 for a missing order as for a forbidden one', async () => {
      orderRepo.findOne.mockResolvedValue(null);
      currentUser = CUSTOMER_B;
      const missing = await request(app.getHttpServer()).get('/orders/999').expect(404);

      orderRepo.findOne.mockResolvedValue(buildOrder());
      const forbidden = await request(app.getHttpServer())
        .get(`/orders/${ORDER_ID}`)
        .expect(404);

      expect(forbidden.body.message).toEqual(missing.body.message);
    });
  });

  // ─── (a) + (b) GET /orders/:id/invoice ─────────────────────

  describe('GET /orders/:id/invoice', () => {
    beforeEach(() => {
      orderRepo.findOne.mockResolvedValue(buildOrder());
    });

    it('lets the owner read their invoice', async () => {
      currentUser = CUSTOMER_A;
      const res = await request(app.getHttpServer())
        .get(`/orders/${ORDER_ID}/invoice`)
        .expect(200);
      expect(res.body.invoice_number).toBe('INV-ORD-100');
    });

    it('hides an invoice belonging to another customer behind a 404', async () => {
      currentUser = CUSTOMER_B;
      const res = await request(app.getHttpServer())
        .get(`/orders/${ORDER_ID}/invoice`)
        .expect(404);
      expect(JSON.stringify(res.body)).not.toContain('INV-ORD-100');
      expect(JSON.stringify(res.body)).not.toContain('01700000001');
    });

    it('lets an ADMIN read any invoice', async () => {
      currentUser = ADMIN;
      await request(app.getHttpServer()).get(`/orders/${ORDER_ID}/invoice`).expect(200);
    });
  });

  // ─── (a) + (b) GET /payments/order/:orderId ────────────────

  describe('GET /payments/order/:orderId', () => {
    beforeEach(() => {
      paymentRepo.findOne.mockResolvedValue({
        id: 7,
        transaction_id: 'TXN-SECRET-1',
        amount: 500,
        currency: 'BDT',
        status: 'PENDING',
        payment_method: 'COD',
        order: buildOrder(),
      });
    });

    it('lets the owner read their payment', async () => {
      currentUser = CUSTOMER_A;
      const res = await request(app.getHttpServer())
        .get(`/payments/order/${ORDER_ID}`)
        .expect(200);
      expect(res.body.transaction_id).toBe('TXN-SECRET-1');
    });

    it('hides a payment belonging to another customer behind a 404', async () => {
      currentUser = CUSTOMER_B;
      const res = await request(app.getHttpServer())
        .get(`/payments/order/${ORDER_ID}`)
        .expect(404);
      expect(JSON.stringify(res.body)).not.toContain('TXN-SECRET-1');
    });

    it('lets an ADMIN read any payment', async () => {
      currentUser = ADMIN;
      const res = await request(app.getHttpServer())
        .get(`/payments/order/${ORDER_ID}`)
        .expect(200);
      expect(res.body.transaction_id).toBe('TXN-SECRET-1');
    });
  });

  // ─── (e) POST /orders/:id/cancel ───────────────────────────

  describe('POST /orders/:id/cancel', () => {
    beforeEach(() => {
      orderRepo.findOne.mockResolvedValue(buildOrder());
    });

    it('refuses to cancel an order belonging to another customer with 403', async () => {
      currentUser = CUSTOMER_B;
      await request(app.getHttpServer())
        .post(`/orders/${ORDER_ID}/cancel`)
        .send({ reason: 'not mine' })
        .expect(403);
    });

    it('moves no stock when the cancel is refused', async () => {
      currentUser = CUSTOMER_B;
      await request(app.getHttpServer())
        .post(`/orders/${ORDER_ID}/cancel`)
        .send({ reason: 'not mine' })
        .expect(403);

      expect(inventoryService.releaseVariantStock).not.toHaveBeenCalled();
      expect(inventoryService.reserveVariantStock).not.toHaveBeenCalled();
    });

    it('returns 404, not 403, when the order does not exist', async () => {
      orderRepo.findOne.mockResolvedValue(null);
      currentUser = CUSTOMER_B;
      await request(app.getHttpServer()).post('/orders/999/cancel').expect(404);
      expect(inventoryService.releaseVariantStock).not.toHaveBeenCalled();
    });
  });

  // ─── (c) sort injection ────────────────────────────────────

  describe('GET /orders sort handling (ADMIN)', () => {
    beforeEach(() => {
      currentUser = ADMIN;
    });

    it.each([
      'id;DROP TABLE users',
      'id; DROP TABLE users; --',
      "id' OR '1'='1",
      'created_at, (SELECT password FROM users LIMIT 1)',
    ])('falls back to a safe column for sortBy=%s', async (attempt) => {
      await request(app.getHttpServer()).get('/orders').query({ sortBy: attempt }).expect(200);

      expect(capturedOrderBy).toBe('order.created_at');
      expect(capturedOrderBy).not.toContain('DROP');
      expect(capturedOrderBy).not.toContain(';');
    });

    it('honours a whitelisted sort column', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ sortBy: 'order_number' })
        .expect(200);

      expect(capturedOrderBy).toBe('order.order_number');
    });

    it('rejects a non-enum sortOrder outright', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ sortOrder: 'ASC; DROP TABLE users' })
        .expect(400);
    });
  });

  // ─── (d) pagination limit ──────────────────────────────────

  describe('GET /orders pagination limits (ADMIN)', () => {
    beforeEach(() => {
      currentUser = ADMIN;
    });

    it('rejects limit=1000000 with 400', async () => {
      const res = await request(app.getHttpServer())
        .get('/orders')
        .query({ limit: 1000000 })
        .expect(400);

      expect(JSON.stringify(res.body)).toMatch(/limit/i);
    });

    it('rejects limit=101 with 400', async () => {
      await request(app.getHttpServer()).get('/orders').query({ limit: 101 }).expect(400);
    });

    it('accepts limit=100', async () => {
      await request(app.getHttpServer()).get('/orders').query({ limit: 100 }).expect(200);
    });

    it('rejects limit=0 with 400', async () => {
      await request(app.getHttpServer()).get('/orders').query({ limit: 0 }).expect(400);
    });
  });

  // ─── RolesGuard still protects the staff-only list ─────────

  describe('GET /orders role enforcement', () => {
    it('denies a plain customer with 403', async () => {
      currentUser = CUSTOMER_A;
      await request(app.getHttpServer()).get('/orders').expect(403);
    });

    it('allows ADMIN', async () => {
      currentUser = ADMIN;
      await request(app.getHttpServer()).get('/orders').expect(200);
    });

    it('allows SUPER_ADMIN via the RolesGuard bypass', async () => {
      currentUser = { sub: 10, phone: '01700000010', role: Role.SUPER_ADMIN };
      await request(app.getHttpServer()).get('/orders').expect(200);
    });
  });
});
