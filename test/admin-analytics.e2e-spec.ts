/**
 * ============================================================
 * GET /admin/analytics/orders/today — authorization + boundary
 * ============================================================
 *
 * Real AdminController with the real RolesGuard; the Order repository
 * is a double that records the query builder calls, so the UTC window
 * the service derives from Asia/Dhaka is asserted directly. No
 * database is touched.
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';

import { AdminController } from '../src/admin/admin.controller';
import { AdminService } from '../src/admin/admin.service';
import { Order } from '../src/orders/entities/order.entity';
import { Product } from '../src/products/entities/product.entity';
import { Inventory } from '../src/inventory/entities/inventory.entity';
import { User } from '../src/users/entities/user.entity';
import { Role } from '../src/common/enums/role.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';
import { dhakaTodayRangeUtc } from '../src/common/helpers/timezone.helper';

let currentUser: JwtPayload | undefined;

/** [condition, params] pairs passed to where/andWhere, per request. */
let wheres: Array<[string, unknown]> = [];
/** Aggregate expressions passed to select(). */
let selects: string[] = [];

let countResult = '7';
let revenueResult = '1500.50';
let rawOneCall = 0;

function makeQb() {
  const qb = {
    select: jest.fn((expr: string) => {
      selects.push(expr);
      return qb;
    }),
    addSelect: jest.fn(() => qb),
    where: jest.fn((c: string, p?: unknown) => {
      wheres.push([c, p]);
      return qb;
    }),
    andWhere: jest.fn((c: string, p?: unknown) => {
      wheres.push([c, p]);
      return qb;
    }),
    groupBy: jest.fn(() => qb),
    orderBy: jest.fn(() => qb),
    getRawMany: jest.fn(async () => []),
    // First call is the count query, second the revenue query.
    getRawOne: jest.fn(async () => {
      rawOneCall += 1;
      return rawOneCall === 1 ? { count: countResult } : { total: revenueResult };
    }),
  };
  return qb;
}

const orderRepo = { createQueryBuilder: jest.fn(() => makeQb()), count: jest.fn(async () => 0) };
const stubRepo = () => ({ createQueryBuilder: jest.fn(() => makeQb()), count: jest.fn(async () => 0) });

describe('Admin analytics — orders today', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        AdminService,
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(Product), useValue: stubRepo() },
        { provide: getRepositoryToken(Inventory), useValue: stubRepo() },
        { provide: getRepositoryToken(User), useValue: stubRepo() },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: { user?: JwtPayload }, _res: unknown, next: () => void) => {
      req.user = currentUser;
      next();
    });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    wheres = [];
    selects = [];
    rawOneCall = 0;
    countResult = '7';
    revenueResult = '1500.50';
    currentUser = { sub: 9, phone: '0170000009', role: Role.ADMIN };
  });

  const today = () => request(app.getHttpServer()).get('/admin/analytics/orders/today');

  describe('authorization', () => {
    it('allows ADMIN', async () => {
      currentUser = { sub: 9, phone: '0170000009', role: Role.ADMIN };
      await today().expect(200);
    });

    it('allows SUPER_ADMIN through the RolesGuard bypass', async () => {
      currentUser = { sub: 1, phone: '0170000001', role: Role.SUPER_ADMIN };
      await today().expect(200);
    });

    it('denies a plain customer with 403', async () => {
      currentUser = { sub: 2, phone: '0170000002', role: Role.USER };
      await today().expect(403);
    });

    it('denies MANAGER with 403 — analytics is ADMIN-scoped', async () => {
      currentUser = { sub: 3, phone: '0170000003', role: Role.MANAGER };
      await today().expect(403);
    });

    it('denies a request with no role', async () => {
      currentUser = undefined;
      await today().expect(403);
    });
  });

  describe('Asia/Dhaka business day', () => {
    it('reports the timezone it counted in', async () => {
      const res = await today().expect(200);
      expect(res.body.timezone).toBe('Asia/Dhaka');
    });

    it('bounds the query by the Dhaka day, as a half-open UTC range', async () => {
      await today().expect(200);

      const from = wheres.find(([c]) => c.includes('created_at >='));
      const to = wheres.find(([c]) => c.includes('created_at <') && !c.includes('>='));
      expect(from).toBeDefined();
      expect(to).toBeDefined();

      const expected = dhakaTodayRangeUtc();
      const fromParam = (from?.[1] as { from: Date }).from;
      const toParam = (to?.[1] as { to: Date }).to;

      // Same Dhaka day as a freshly computed range.
      expect(fromParam.getTime()).toBe(expected.from.getTime());
      expect(toParam.getTime()).toBe(expected.to.getTime());
      // Exactly 24 hours, and the start is 18:00 UTC (00:00 Dhaka).
      expect(toParam.getTime() - fromParam.getTime()).toBe(86_400_000);
      expect(fromParam.getUTCHours()).toBe(18);
    });

    it('echoes the counted window so a client can show it', async () => {
      const res = await today().expect(200);
      const expected = dhakaTodayRangeUtc();

      expect(res.body.range_start).toBe(expected.from.toISOString());
      expect(res.body.range_end).toBe(expected.to.toISOString());
    });

    it('compares the bare column, keeping the created_at index usable', async () => {
      await today().expect(200);
      for (const [condition] of wheres) {
        expect(condition).not.toMatch(/AT TIME ZONE|::date|DATE_TRUNC/);
      }
    });
  });

  describe('counting rules', () => {
    it('counts every status, but excludes CANCELLED from revenue', async () => {
      await today().expect(200);

      const cancelled = wheres.filter(([c]) => c.includes('status !='));
      // One query (revenue) excludes CANCELLED; the count query does not.
      expect(cancelled).toHaveLength(1);
      expect(cancelled[0][1]).toEqual({ cancelled: OrderStatus.CANCELLED });
    });

    it('returns the counted totals as numbers', async () => {
      countResult = '7';
      revenueResult = '1500.50';

      const res = await today().expect(200);

      expect(res.body.total_orders).toBe(7);
      expect(res.body.total_revenue).toBe(1500.5);
    });

    it('reports zero rather than null on an empty day', async () => {
      countResult = '0';
      revenueResult = '0';

      const res = await today().expect(200);

      expect(res.body.total_orders).toBe(0);
      expect(res.body.total_revenue).toBe(0);
    });

    it('sums final_amount, coalesced so an empty day is not null', async () => {
      await today().expect(200);
      expect(selects.some((s) => /COALESCE\(SUM\(order\.final_amount\), 0\)/.test(s))).toBe(true);
    });
  });
});
