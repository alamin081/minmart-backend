/**
 * ============================================================
 * UsersService.getCustomerStats — unit tests
 * ============================================================
 *
 * The aggregate itself runs in Postgres, so what is under test here is
 * everything around it: the shape of the SQL that is sent, that every
 * status literal travels as a bound parameter, and the conversion of
 * the raw row (bigint and numeric both arrive as strings) into the
 * CustomerStats contract.
 *
 * ─── Fixture: customer 7 ────────────────────────────────────
 *
 *   #  status            final_amount   created_at
 *   1  CANCELLED              999.00    2025-12-01   <- earliest of all
 *   2  DELIVERED             1200.50    2026-01-10
 *   3  DELIVERED              800.00    2026-02-14
 *   4  PROCESSING            1499.50    2026-04-20
 *   5  DELIVERED              499.50    2026-05-05
 *   6  PENDING                250.25    2026-06-01
 *   7  CANCELLED              500.00    2026-07-15   <- latest of all
 *
 * Worked by hand:
 *
 *   total_orders        = 7            (every row, CANCELLED included)
 *   cancelled_orders    = 2            (#1, #7)
 *   delivered_orders    = 3            (#2, #3, #5)
 *   total_spent         = 1200.50 + 800.00 + 499.50       = 2500.00
 *   average_order_value = 2500.00 / 3  = 833.3333...      ->  833.33
 *   pending_amount      = 1499.50 + 250.25                = 1749.75
 *   first_order_at      = 2026-01-10   (#2, NOT #1 — cancelled excluded)
 *   last_order_at       = 2026-06-01   (#6, NOT #7 — cancelled excluded)
 *
 * The two CANCELLED rows deliberately bracket the range, so a bug that
 * forgot to exclude them would move both ends of the date window.
 */

import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { UsersService } from '../users.service';
import { User } from '../entities/user.entity';
import { Order } from '../../orders/entities/order.entity';
import { AuditService } from '../../audit/audit.service';
import { SessionsService } from '../../sessions/sessions.service';
import { UserAddressesService } from '../../user-addresses/user-addresses.service';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Role } from '../../common/enums/role.enum';
import { AccountStatus } from '../../common/enums/account-status.enum';

// ─── Fixture ─────────────────────────────────────────────────

const CUSTOMER_ID = 7;

interface FixtureOrder {
  status: OrderStatus;
  final_amount: number;
  created_at: Date;
}

const FIXTURE: FixtureOrder[] = [
  { status: OrderStatus.CANCELLED, final_amount: 999.0, created_at: new Date('2025-12-01T10:00:00Z') },
  { status: OrderStatus.DELIVERED, final_amount: 1200.5, created_at: new Date('2026-01-10T10:00:00Z') },
  { status: OrderStatus.DELIVERED, final_amount: 800.0, created_at: new Date('2026-02-14T10:00:00Z') },
  { status: OrderStatus.PROCESSING, final_amount: 1499.5, created_at: new Date('2026-04-20T10:00:00Z') },
  { status: OrderStatus.DELIVERED, final_amount: 499.5, created_at: new Date('2026-05-05T10:00:00Z') },
  { status: OrderStatus.PENDING, final_amount: 250.25, created_at: new Date('2026-06-01T10:00:00Z') },
  { status: OrderStatus.CANCELLED, final_amount: 500.0, created_at: new Date('2026-07-15T10:00:00Z') },
];

const IN_FLIGHT = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
  OrderStatus.OUT_FOR_DELIVERY,
];

/**
 * Stands in for the database: applies the same FILTER predicates the
 * query uses and returns them the way node-postgres does — COUNT as a
 * bigint string, SUM over `decimal` as a numeric string.
 */
function aggregate(rows: FixtureOrder[]) {
  const delivered = rows.filter((r) => r.status === OrderStatus.DELIVERED);
  const inFlight = rows.filter((r) => IN_FLIGHT.includes(r.status));
  const notCancelled = rows.filter((r) => r.status !== OrderStatus.CANCELLED);
  const sum = (rs: FixtureOrder[]) => rs.reduce((t, r) => t + r.final_amount, 0);
  const times = notCancelled.map((r) => r.created_at.getTime());

  return {
    total_orders: String(rows.length),
    cancelled_orders: String(rows.filter((r) => r.status === OrderStatus.CANCELLED).length),
    delivered_orders: String(delivered.length),
    total_spent: sum(delivered).toFixed(2),
    pending_amount: sum(inFlight).toFixed(2),
    first_order_at: times.length ? new Date(Math.min(...times)) : null,
    last_order_at: times.length ? new Date(Math.max(...times)) : null,
  };
}

/** An empty aggregate: one row, COUNT 0, every SUM and MIN/MAX null. */
const EMPTY_ROW = {
  total_orders: '0',
  cancelled_orders: '0',
  delivered_orders: '0',
  total_spent: '0',
  pending_amount: '0',
  first_order_at: null,
  last_order_at: null,
};

const CUSTOMER: Partial<User> = {
  id: CUSTOMER_ID,
  full_name: 'Rahim Uddin',
  phone: '01700000007',
  role: Role.USER,
  status: AccountStatus.ACTIVE,
};

// ─── Query-builder double ────────────────────────────────────

/** Everything the service fed to the builder, for inspecting the SQL. */
interface Captured {
  selects: string[];
  wheres: string[];
  parameters: Record<string, unknown>;
}

function makeQueryBuilder(rawResult: unknown, captured: Captured) {
  const qb: Record<string, jest.Mock> = {
    select: jest.fn((sql: string) => (captured.selects.push(sql), qb)),
    addSelect: jest.fn((sql: string) => (captured.selects.push(sql), qb)),
    where: jest.fn((sql: string, params: Record<string, unknown>) => {
      captured.wheres.push(sql);
      Object.assign(captured.parameters, params);
      return qb;
    }),
    setParameters: jest.fn((params: Record<string, unknown>) => {
      Object.assign(captured.parameters, params);
      return qb;
    }),
    getRawOne: jest.fn().mockResolvedValue(rawResult),
  };
  return qb;
}

describe('UsersService.getCustomerStats', () => {
  let service: UsersService;
  let userRepo: { findOne: jest.Mock };
  let orderRepo: { createQueryBuilder: jest.Mock };
  let captured: Captured;

  async function build(rawResult: unknown) {
    captured = { selects: [], wheres: [], parameters: {} };
    userRepo = { findOne: jest.fn().mockResolvedValue(CUSTOMER) };
    orderRepo = {
      createQueryBuilder: jest.fn(() => makeQueryBuilder(rawResult, captured)),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionsService, useValue: { revokeAllUserSessions: jest.fn() } },
        { provide: UserAddressesService, useValue: { findByUser: jest.fn() } },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  }

  // ─── The fixture, worked by hand ───────────────────────────

  describe('with the seven-order fixture', () => {
    beforeEach(() => build(aggregate(FIXTURE)));

    it('derives the raw row the hand-worked way', () => {
      // Guards the fixture itself: if these drift, every expectation
      // below is measuring the wrong thing.
      const raw = aggregate(FIXTURE);
      expect(raw.total_orders).toBe('7');
      expect(raw.cancelled_orders).toBe('2');
      expect(raw.delivered_orders).toBe('3');
      expect(raw.total_spent).toBe('2500.00');
      expect(raw.pending_amount).toBe('1749.75');
    });

    it('returns the hand-computed statistics', async () => {
      const stats = await service.getCustomerStats(CUSTOMER_ID);

      expect(stats).toEqual({
        total_orders: 7,
        cancelled_orders: 2,
        total_spent: 2500.0,
        average_order_value: 833.33, // 2500.00 / 3, to two places
        pending_amount: 1749.75,
        first_order_at: new Date('2026-01-10T10:00:00Z'),
        last_order_at: new Date('2026-06-01T10:00:00Z'),
      });
    });

    it('excludes cancelled orders from both ends of the date range', async () => {
      const stats = await service.getCustomerStats(CUSTOMER_ID);

      // #1 (2025-12-01) and #7 (2026-07-15) are both CANCELLED and both
      // outside the reported window.
      expect(stats.first_order_at).not.toEqual(new Date('2025-12-01T10:00:00Z'));
      expect(stats.last_order_at).not.toEqual(new Date('2026-07-15T10:00:00Z'));
    });

    it('leaves cancelled money out of both buckets', async () => {
      const stats = await service.getCustomerStats(CUSTOMER_ID);

      // The two cancelled orders are worth 999.00 + 500.00 = 1499.00,
      // which appears in neither figure.
      expect(stats.total_spent + stats.pending_amount).toBe(4249.75);
    });

    it('runs exactly one aggregate query', async () => {
      await service.getCustomerStats(CUSTOMER_ID);
      expect(orderRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
    });

    it('binds every status literal as a parameter', async () => {
      await service.getCustomerStats(CUSTOMER_ID);

      expect(captured.parameters).toMatchObject({
        userId: CUSTOMER_ID,
        cancelled: OrderStatus.CANCELLED,
        delivered: OrderStatus.DELIVERED,
        pending: OrderStatus.PENDING,
        confirmed: OrderStatus.CONFIRMED,
        processing: OrderStatus.PROCESSING,
        outForDelivery: OrderStatus.OUT_FOR_DELIVERY,
      });

      // Nothing is interpolated: no SQL fragment carries a status value
      // or the customer id as a literal.
      const sql = [...captured.selects, ...captured.wheres].join('\n');
      for (const status of Object.values(OrderStatus)) {
        expect(sql).not.toContain(status);
      }
      expect(sql).not.toContain(String(CUSTOMER_ID));
    });

    it('scopes the aggregate to the customer via the indexed FK', async () => {
      await service.getCustomerStats(CUSTOMER_ID);
      expect(captured.wheres).toEqual(['o.user_id = :userId']);
    });
  });

  // ─── A customer who has never ordered ──────────────────────

  describe('with no orders', () => {
    beforeEach(() => build(EMPTY_ROW));

    it('returns zeroes and nulls rather than throwing', async () => {
      const stats = await service.getCustomerStats(CUSTOMER_ID);

      expect(stats).toEqual({
        total_orders: 0,
        cancelled_orders: 0,
        total_spent: 0,
        average_order_value: 0, // no division by zero
        pending_amount: 0,
        first_order_at: null,
        last_order_at: null,
      });
    });
  });

  describe('when the aggregate returns nothing at all', () => {
    beforeEach(() => build(undefined));

    it('still answers with zeroes', async () => {
      const stats = await service.getCustomerStats(CUSTOMER_ID);
      expect(stats.total_orders).toBe(0);
      expect(stats.average_order_value).toBe(0);
      expect(stats.first_order_at).toBeNull();
    });
  });

  // ─── Unknown customer ──────────────────────────────────────

  describe('when the customer does not exist', () => {
    beforeEach(async () => {
      await build(EMPTY_ROW);
      userRepo.findOne.mockResolvedValue(null);
    });

    it('throws 404 and never runs the aggregate', async () => {
      await expect(service.getCustomerStats(404)).rejects.toBeInstanceOf(NotFoundException);
      expect(orderRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });
});

// ─── Addresses ───────────────────────────────────────────────

describe('UsersService.getCustomerAddresses', () => {
  let service: UsersService;
  let userRepo: { findOne: jest.Mock };
  let addresses: { findByUser: jest.Mock };

  beforeEach(async () => {
    userRepo = { findOne: jest.fn().mockResolvedValue(CUSTOMER) };
    addresses = { findByUser: jest.fn().mockResolvedValue([{ id: 1, label: 'Home' }]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Order), useValue: { createQueryBuilder: jest.fn() } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionsService, useValue: { revokeAllUserSessions: jest.fn() } },
        { provide: UserAddressesService, useValue: addresses },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  it('reads through the existing address service', async () => {
    const result = await service.getCustomerAddresses(CUSTOMER_ID);

    expect(addresses.findByUser).toHaveBeenCalledWith(CUSTOMER_ID);
    expect(result).toEqual([{ id: 1, label: 'Home' }]);
  });

  it('throws 404 for an unknown customer without reading addresses', async () => {
    userRepo.findOne.mockResolvedValue(null);

    await expect(service.getCustomerAddresses(404)).rejects.toBeInstanceOf(NotFoundException);
    expect(addresses.findByUser).not.toHaveBeenCalled();
  });
});
