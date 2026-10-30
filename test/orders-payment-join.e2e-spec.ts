/**
 * ============================================================
 * Orders listing — Payment join and payment_status filtering
 * ============================================================
 *
 * Real OrdersController + real OrdersService + real ValidationPipe and
 * RolesGuard; only the TypeORM repository is a double, so the SQL the
 * service builds is asserted directly. No database is touched.
 *
 * Covers:
 *   - COD order with no payments row stays in the list (payment null)
 *   - SSLCommerz PENDING / SUCCESS / FAILED / CANCELLED / REFUNDED
 *   - NONE filter selects only orders without a payments row
 *   - NONE and PENDING are never conflated
 *   - gateway_response / gateway_url never reach the list payload
 *   - mixed payment states paginate correctly, with no duplicate orders
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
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

import { Role } from '../src/common/enums/role.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { PaymentStatus } from '../src/common/enums/payment-status.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';

const ADMIN: JwtPayload = { sub: 9, phone: '01700000009', role: Role.ADMIN };

let currentUser: JwtPayload;

/** What the service asked the query builder to do, per request. */
let joins: Array<[string, string]> = [];
let selects: string[] = [];
let wheres: Array<[string, unknown]> = [];
let pagination: { offset?: number; limit?: number; skip?: number; take?: number } = {};

/** Rows the repository double returns, and the total it reports. */
let rows: Partial<Order>[] = [];
let totalCount = 0;

function mockQueryBuilder() {
  const qb = {
    leftJoin: jest.fn((relation: string, alias: string) => {
      joins.push([relation, alias]);
      return qb;
    }),
    leftJoinAndSelect: jest.fn((relation: string, alias: string) => {
      joins.push([relation, alias]);
      return qb;
    }),
    addSelect: jest.fn((cols: string | string[]) => {
      selects.push(...(Array.isArray(cols) ? cols : [cols]));
      return qb;
    }),
    andWhere: jest.fn((condition: string, params?: unknown) => {
      wheres.push([condition, params]);
      return qb;
    }),
    where: jest.fn(() => qb),
    orderBy: jest.fn(() => qb),
    offset: jest.fn((n: number) => {
      pagination.offset = n;
      return qb;
    }),
    limit: jest.fn((n: number) => {
      pagination.limit = n;
      return qb;
    }),
    // Present so the test fails loudly if the service ever goes back to
    // skip/take, which would silently restore the 3-query plan.
    skip: jest.fn((n: number) => {
      pagination.skip = n;
      return qb;
    }),
    take: jest.fn((n: number) => {
      pagination.take = n;
      return qb;
    }),
    getManyAndCount: jest.fn(async () => [rows, totalCount]),
  };
  return qb;
}

const orderRepo = {
  findOne: jest.fn(),
  createQueryBuilder: jest.fn(() => mockQueryBuilder()),
};

function repoStub() {
  return { findOne: jest.fn(), createQueryBuilder: jest.fn(() => mockQueryBuilder()) };
}

/** An order as the list returns it: to-one payment, no items. */
function orderRow(id: number, payment: Partial<Order['payment']> | null): Partial<Order> {
  return {
    id,
    order_number: `ORD-${id}`,
    status: OrderStatus.PENDING,
    payment_method: payment ? 'SSLCOMMERZ' : 'COD',
    final_amount: 500,
    payment: payment as Order['payment'],
  };
}

describe('Orders listing — payment join', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const dataSource = { createQueryRunner: jest.fn() };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        OrdersService,
        InvoiceService,
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(OrderItem), useValue: repoStub() },
        { provide: getRepositoryToken(OrderStatusHistory), useValue: repoStub() },
        { provide: getRepositoryToken(Product), useValue: repoStub() },
        { provide: getRepositoryToken(ProductVariant), useValue: repoStub() },
        { provide: getRepositoryToken(ProductImage), useValue: repoStub() },
        { provide: InventoryService, useValue: {} },
        { provide: CouponsService, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: { user?: JwtPayload }, _res: unknown, next: () => void) => {
      req.user = currentUser;
      next();
    });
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
    joins = [];
    selects = [];
    wheres = [];
    pagination = {};
    rows = [];
    totalCount = 0;
    currentUser = ADMIN;
  });

  // ─── Join shape ────────────────────────────────────────────

  describe('query shape', () => {
    it('LEFT JOINs the payment relation', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(joins).toContainEqual(['order.payment', 'payment']);
    });

    it('does NOT join order.items (that would force a 3-query plan)', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      const joined = joins.map(([relation]) => relation);
      expect(joined).not.toContain('order.items');
      expect(joined).not.toContain('items.product');
      expect(joined).not.toContain('items.variant');
    });

    it('selects only the five approved payment columns', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      const payment = selects.filter((c) => c.startsWith('payment.'));
      expect(payment.sort()).toEqual(
        [
          'payment.id',
          'payment.paid_at',
          'payment.payment_method',
          'payment.status',
          'payment.transaction_id',
        ].sort(),
      );
    });

    it('never selects gateway_response or gateway_url', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(selects).not.toContain('payment.gateway_response');
      expect(selects).not.toContain('payment.gateway_url');
      expect(selects.join(',')).not.toMatch(/gateway/);
    });

    it('adds no payment predicate when no filter is given', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(wheres.filter(([c]) => c.includes('payment'))).toEqual([]);
    });
  });

  // ─── NONE vs PENDING ───────────────────────────────────────

  describe('payment_status=NONE', () => {
    it('filters on payment.id IS NULL', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: 'NONE' })
        .expect(200);

      expect(wheres).toContainEqual(['payment.id IS NULL', undefined]);
    });

    it('is not translated into a PENDING comparison', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: 'NONE' })
        .expect(200);

      expect(wheres.some(([c]) => c.includes('payment.status'))).toBe(false);
      expect(JSON.stringify(wheres)).not.toContain('PENDING');
    });

    it('returns COD orders, whose payment is null', async () => {
      rows = [orderRow(1, null), orderRow(2, null)];
      totalCount = 2;

      const res = await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: 'NONE' })
        .expect(200);

      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].payment).toBeNull();
      expect(res.body.data[0].payment_method).toBe('COD');
    });
  });

  describe('explicit payment statuses', () => {
    it.each([
      PaymentStatus.PENDING,
      PaymentStatus.SUCCESS,
      PaymentStatus.FAILED,
      PaymentStatus.CANCELLED,
      PaymentStatus.REFUNDED,
    ])('%s filters on a parameterised payment.status', async (status) => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: status })
        .expect(200);

      expect(wheres).toContainEqual([
        'payment.status = :paymentStatus',
        { paymentStatus: status },
      ]);
      // Parameterised, never interpolated.
      expect(wheres.some(([c]) => c.includes(status))).toBe(false);
      expect(wheres.some(([c]) => c.includes('payment.id IS NULL'))).toBe(false);
    });

    it('rejects an unknown payment_status with 400', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: 'BOGUS' })
        .expect(400);
    });

    it('rejects a SQL fragment as payment_status with 400', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ payment_status: "SUCCESS' OR '1'='1" })
        .expect(400);
    });
  });

  // ─── COD / SSLCommerz coexistence ──────────────────────────

  describe('orders without a payments row are never dropped', () => {
    it('keeps COD orders in an unfiltered list', async () => {
      rows = [
        orderRow(1, null), // COD
        orderRow(2, { id: 10, status: PaymentStatus.SUCCESS } as Order['payment']),
      ];
      totalCount = 2;

      const res = await request(app.getHttpServer()).get('/orders').expect(200);

      expect(res.body.data.map((o: { id: number }) => o.id)).toEqual([1, 2]);
      expect(res.body.data[0].payment).toBeNull();
      expect(res.body.data[1].payment.status).toBe('SUCCESS');
    });
  });

  // ─── Pagination with mixed states ──────────────────────────

  describe('pagination', () => {
    it('paginates with offset/limit, not skip/take (keeps the 2-query plan)', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ page: 3, limit: 20 })
        .expect(200);

      expect(pagination).toEqual({ offset: 40, limit: 20 });
      expect(pagination.skip).toBeUndefined();
      expect(pagination.take).toBeUndefined();
    });

    it('reports meta consistently for a mixed-state page', async () => {
      rows = [
        orderRow(1, null),
        orderRow(2, { id: 2, status: PaymentStatus.PENDING } as Order['payment']),
        orderRow(3, { id: 3, status: PaymentStatus.SUCCESS } as Order['payment']),
        orderRow(4, { id: 4, status: PaymentStatus.FAILED } as Order['payment']),
        orderRow(5, { id: 5, status: PaymentStatus.REFUNDED } as Order['payment']),
      ];
      totalCount = 42;

      const res = await request(app.getHttpServer())
        .get('/orders')
        .query({ page: 2, limit: 5 })
        .expect(200);

      expect(res.body.meta).toEqual({ total: 42, page: 2, limit: 5, totalPages: 9 });
      expect(res.body.data).toHaveLength(5);
    });

    it('returns no duplicate order ids', async () => {
      rows = [
        orderRow(1, null),
        orderRow(2, { id: 2, status: PaymentStatus.SUCCESS } as Order['payment']),
        orderRow(3, { id: 3, status: PaymentStatus.PENDING } as Order['payment']),
      ];
      totalCount = 3;

      const res = await request(app.getHttpServer()).get('/orders').expect(200);

      const ids = res.body.data.map((o: { id: number }) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  // ─── Order status and payment status stay independent ──────

  describe('independent lifecycles', () => {
    it('combines an order-status and a payment-status filter as two predicates', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ status: OrderStatus.CONFIRMED, payment_status: PaymentStatus.SUCCESS })
        .expect(200);

      expect(wheres).toContainEqual([
        'order.status = :status',
        { status: OrderStatus.CONFIRMED },
      ]);
      expect(wheres).toContainEqual([
        'payment.status = :paymentStatus',
        { paymentStatus: PaymentStatus.SUCCESS },
      ]);
    });
  });

  // ─── Search ────────────────────────────────────────────────

  describe('search filter', () => {
    it('matches order number and customer fields in one bracketed predicate', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ search: 'ORD-100' })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('ILIKE'));
      expect(clause).toBeDefined();
      expect(clause?.[0]).toContain('order.order_number ILIKE :search');
      expect(clause?.[0]).toContain('user.full_name ILIKE :search');
      expect(clause?.[0]).toContain('user.email ILIKE :search');
      expect(clause?.[0]).toContain('user.phone ILIKE :search');
      // Bracketed, so the ORs cannot widen the other filters.
      expect(clause?.[0].trim().startsWith('(')).toBe(true);
      expect(clause?.[0].trim().endsWith(')')).toBe(true);
    });

    it('binds the term as a parameter, never interpolated', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ search: "x' OR '1'='1" })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('ILIKE'));
      expect(clause?.[1]).toEqual({ search: "%x' OR '1'='1%" });
      expect(clause?.[0]).not.toContain("1'='1");
    });

    it('trims surrounding whitespace', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ search: '  ORD-100  ' })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('ILIKE'));
      expect(clause?.[1]).toEqual({ search: '%ORD-100%' });
    });

    it('adds no predicate when search is absent', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(wheres.some(([c]) => c.includes('ILIKE'))).toBe(false);
    });

    it('rejects a term longer than 100 characters', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ search: 'x'.repeat(101) })
        .expect(400);
    });
  });

  // ─── Customer scope (powers the Customers detail page) ─────

  describe('user_id filter', () => {
    it('scopes the list to one customer on the indexed FK column', async () => {
      await request(app.getHttpServer()).get('/orders').query({ user_id: 7 }).expect(200);

      const clause = wheres.find(([c]) => c.includes('user_id'));
      expect(clause).toBeDefined();
      expect(clause?.[0]).toBe('order.user_id = :userId');
      expect(clause?.[1]).toEqual({ userId: 7 });
    });

    it('binds the id rather than interpolating it', async () => {
      await request(app.getHttpServer()).get('/orders').query({ user_id: 7 }).expect(200);

      const clause = wheres.find(([c]) => c.includes('user_id'));
      expect(clause?.[0]).not.toContain('7');
    });

    it('coerces the query string to a number', async () => {
      await request(app.getHttpServer()).get('/orders?user_id=7').expect(200);

      const clause = wheres.find(([c]) => c.includes('user_id'));
      expect(typeof (clause?.[1] as { userId: unknown }).userId).toBe('number');
    });

    it('combines with the other filters instead of replacing them', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ user_id: 7, status: OrderStatus.DELIVERED })
        .expect(200);

      expect(wheres.some(([c]) => c === 'order.user_id = :userId')).toBe(true);
      expect(wheres.some(([c]) => c === 'order.status = :status')).toBe(true);
    });

    it('adds no predicate when user_id is absent', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(wheres.some(([c]) => c.includes('user_id'))).toBe(false);
    });

    it.each([['0'], ['-1'], ['abc'], ['1.5']])('rejects user_id=%s with 400', async (value) => {
      await request(app.getHttpServer()).get('/orders').query({ user_id: value }).expect(400);
    });
  });

  // ─── Date range (Asia/Dhaka) ───────────────────────────────

  describe('date range filter', () => {
    it('converts start_date to the UTC instant of 00:00 Dhaka', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ start_date: '2026-10-24' })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('created_at >='));
      expect(clause).toBeDefined();
      const params = clause?.[1] as { from: Date };
      expect(params.from.toISOString()).toBe('2026-10-23T18:00:00.000Z');
    });

    it('makes end_date inclusive via an exclusive next-midnight bound', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ end_date: '2026-10-24' })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('created_at <'));
      expect(clause).toBeDefined();
      const params = clause?.[1] as { to: Date };
      expect(params.to.toISOString()).toBe('2026-10-24T18:00:00.000Z');
    });

    it('applies both bounds together', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ start_date: '2026-10-01', end_date: '2026-10-24' })
        .expect(200);

      expect(wheres.some(([c]) => c.includes('created_at >='))).toBe(true);
      expect(wheres.some(([c]) => c.includes('created_at <'))).toBe(true);
    });

    it('compares the bare column so the created_at index stays usable', async () => {
      await request(app.getHttpServer())
        .get('/orders')
        .query({ start_date: '2026-10-24' })
        .expect(200);

      const clause = wheres.find(([c]) => c.includes('created_at'));
      // No AT TIME ZONE / cast wrapping, which would force a seq scan.
      expect(clause?.[0]).not.toMatch(/AT TIME ZONE|::date/);
    });

    it.each(['2026-10-24T00:00:00Z', '24-10-2026', '2026-13-01', 'today'])(
      'rejects malformed date %p with 400',
      async (bad) => {
        await request(app.getHttpServer())
          .get('/orders')
          .query({ start_date: bad })
          .expect(400);
      },
    );

    it('adds no date predicate when neither bound is given', async () => {
      await request(app.getHttpServer()).get('/orders').expect(200);
      expect(wheres.some(([c]) => c.includes('created_at'))).toBe(false);
    });
  });

  // ─── Detail endpoint ───────────────────────────────────────

  describe('GET /orders/:id', () => {
    it('loads the payment relation', async () => {
      orderRepo.findOne.mockResolvedValue({
        id: 1,
        order_number: 'ORD-1',
        user: { id: ADMIN.sub },
        payment: { id: 5, status: PaymentStatus.SUCCESS },
      });

      await request(app.getHttpServer()).get('/orders/1').expect(200);

      const relations = orderRepo.findOne.mock.calls[0][0].relations as string[];
      expect(relations).toContain('payment');
      expect(relations).toContain('items');
    });

    it('returns a COD order with a null payment', async () => {
      orderRepo.findOne.mockResolvedValue({
        id: 2,
        order_number: 'ORD-2',
        payment_method: 'COD',
        user: { id: ADMIN.sub },
        payment: null,
      });

      const res = await request(app.getHttpServer()).get('/orders/2').expect(200);
      expect(res.body.payment).toBeNull();
      expect(res.body.payment_method).toBe('COD');
    });
  });
});
