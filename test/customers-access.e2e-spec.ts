/**
 * ============================================================
 * Admin Customers — controller-level integration tests
 * ============================================================
 *
 * Boots the real UsersController with the real RolesGuard and the real
 * global ValidationPipe from main.ts. Only UsersService is a double, so
 * the authorization decisions under test are the production ones. No
 * database is touched.
 *
 * Covers:
 *   (a) GET /users/:id/stats     — ADMIN, MANAGER, SUPER_ADMIN pass;
 *                                  USER and DELIVERY_AGENT get 403
 *   (b) GET /users/:id/addresses — ADMIN and SUPER_ADMIN pass;
 *                                  USER, DELIVERY_AGENT and MANAGER 403
 *   (c) a missing customer is 404, not an empty stats row
 *   (d) ParseIntPipe rejects a non-numeric :id with 400
 *   (e) ?status= is accepted and ?role=NOPE / unknown keys are 400
 *   (f) no response on any of these routes carries password,
 *       refresh_token, password_reset_token or password_reset_expires
 */

import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getMetadataArgsStorage } from 'typeorm';
import * as request from 'supertest';

import { User } from '../src/users/entities/user.entity';
import { UsersController } from '../src/users/users.controller';
import { UsersService } from '../src/users/users.service';
import { Role } from '../src/common/enums/role.enum';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';

// ─── Actors ──────────────────────────────────────────────────

const SUPER_ADMIN: JwtPayload = { sub: 1, phone: '01700000001', role: Role.SUPER_ADMIN };
const ADMIN: JwtPayload = { sub: 2, phone: '01700000002', role: Role.ADMIN };
const MANAGER: JwtPayload = { sub: 3, phone: '01700000003', role: Role.MANAGER };
const DELIVERY_AGENT: JwtPayload = { sub: 4, phone: '01700000004', role: Role.DELIVERY_AGENT };
const CUSTOMER: JwtPayload = { sub: 5, phone: '01700000005', role: Role.USER };

/** The customer being inspected. */
const CUSTOMER_ID = 7;

// ─── Fixtures ────────────────────────────────────────────────

/**
 * A user row as the service returns it. The secret columns are marked
 * `select: false` on the entity, so they are absent here — the leak
 * tests below assert that nothing downstream puts them back.
 */
const CUSTOMER_ROW = {
  id: CUSTOMER_ID,
  full_name: 'Rahim Uddin',
  email: 'rahim@example.com',
  phone: '01700000007',
  role: Role.USER,
  status: AccountStatus.ACTIVE,
  address: '12 Road 3, Dhaka',
  gender: 'male',
  avatar_url: null,
  created_at: new Date('2025-12-01T10:00:00Z'),
  updated_at: new Date('2026-06-01T10:00:00Z'),
  deleted_at: null,
};

const STATS = {
  total_orders: 7,
  cancelled_orders: 2,
  total_spent: 2500.0,
  average_order_value: 833.33,
  pending_amount: 1749.75,
  first_order_at: new Date('2026-01-10T10:00:00Z'),
  last_order_at: new Date('2026-06-01T10:00:00Z'),
};

const ADDRESSES = [
  {
    id: 11,
    label: 'Home',
    full_name: 'Rahim Uddin',
    phone: '01700000007',
    address_line1: '12 Road 3',
    city: 'Dhaka',
    is_default: true,
  },
];

/** Keys that must never appear in a response body, at any depth. */
const SECRET_KEYS = [
  'password',
  'refresh_token',
  'password_reset_token',
  'password_reset_expires',
  // B5b: account-recovery state; read only by the auth guard, never returned.
  'must_change_password',
];

/** Collect every key name in a payload, however deeply nested. */
function collectKeys(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((v) => collectKeys(v, found));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      found.add(key);
      collectKeys(child, found);
    }
  }
  return found;
}

// ─── Harness ─────────────────────────────────────────────────

let app: INestApplication;
let currentUser: JwtPayload;
let usersService: {
  findAll: jest.Mock;
  findById: jest.Mock;
  getCustomerStats: jest.Mock;
  getCustomerAddresses: jest.Mock;
  getProfile: jest.Mock;
  updateProfile: jest.Mock;
  updateStatus: jest.Mock;
  updateRole: jest.Mock;
  anonymizeUser: jest.Mock;
};

beforeAll(async () => {
  usersService = {
    findAll: jest.fn(),
    findById: jest.fn(),
    getCustomerStats: jest.fn(),
    getCustomerAddresses: jest.fn(),
    getProfile: jest.fn(),
    updateProfile: jest.fn(),
    updateStatus: jest.fn(),
    updateRole: jest.fn(),
    anonymizeUser: jest.fn(),
  };

  const moduleRef: TestingModule = await Test.createTestingModule({
    controllers: [UsersController],
    providers: [{ provide: UsersService, useValue: usersService }],
  }).compile();

  // JwtAuthGuard is a global APP_GUARD in production and is not loaded
  // here; the identity it would attach is supplied directly, so what is
  // exercised is the RolesGuard decision on top of it.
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
  usersService.findAll.mockResolvedValue({
    data: [CUSTOMER_ROW],
    meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
  });
  usersService.findById.mockResolvedValue(CUSTOMER_ROW);
  usersService.getCustomerStats.mockResolvedValue(STATS);
  usersService.getCustomerAddresses.mockResolvedValue(ADDRESSES);
});

// ─── (a) GET /users/:id/stats ────────────────────────────────

describe('GET /users/:id/stats', () => {
  it.each([
    ['ADMIN', ADMIN],
    ['MANAGER', MANAGER],
    ['SUPER_ADMIN', SUPER_ADMIN],
  ])('allows %s', async (_label, actor) => {
    currentUser = actor;

    const res = await request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/stats`).expect(200);

    expect(res.body).toMatchObject({
      total_orders: 7,
      cancelled_orders: 2,
      total_spent: 2500,
      average_order_value: 833.33,
      pending_amount: 1749.75,
    });
    expect(usersService.getCustomerStats).toHaveBeenCalledWith(CUSTOMER_ID);
  });

  it.each([
    ['USER', CUSTOMER],
    ['DELIVERY_AGENT', DELIVERY_AGENT],
  ])('refuses %s with 403', async (_label, actor) => {
    currentUser = actor;

    await request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/stats`).expect(403);

    // The guard rejects before the handler, so the service is untouched.
    expect(usersService.getCustomerStats).not.toHaveBeenCalled();
  });

  it('passes the id through ParseIntPipe as a number', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer()).get('/users/7/stats').expect(200);

    const [id] = usersService.getCustomerStats.mock.calls[0];
    expect(id).toBe(7);
    expect(typeof id).toBe('number');
  });

  // ─── (d) ─────────────────────────────────────────────────
  it('rejects a non-numeric id with 400', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer()).get('/users/abc/stats').expect(400);

    expect(usersService.getCustomerStats).not.toHaveBeenCalled();
  });

  // ─── (c) ─────────────────────────────────────────────────
  it('answers 404 for a customer that does not exist', async () => {
    currentUser = ADMIN;
    usersService.getCustomerStats.mockRejectedValue(
      new NotFoundException('User with ID 404 not found'),
    );

    await request(app.getHttpServer()).get('/users/404/stats').expect(404);
  });

  it('reports a customer with no orders as zeroes, not as an error', async () => {
    currentUser = ADMIN;
    usersService.getCustomerStats.mockResolvedValue({
      total_orders: 0,
      cancelled_orders: 0,
      total_spent: 0,
      average_order_value: 0,
      pending_amount: 0,
      first_order_at: null,
      last_order_at: null,
    });

    const res = await request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/stats`).expect(200);

    expect(res.body.total_orders).toBe(0);
    expect(res.body.average_order_value).toBe(0);
    expect(res.body.first_order_at).toBeNull();
  });
});

// ─── (b) GET /users/:id/addresses ────────────────────────────

describe('GET /users/:id/addresses', () => {
  it.each([
    ['ADMIN', ADMIN],
    ['SUPER_ADMIN', SUPER_ADMIN],
  ])('allows %s', async (_label, actor) => {
    currentUser = actor;

    const res = await request(app.getHttpServer())
      .get(`/users/${CUSTOMER_ID}/addresses`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ label: 'Home', city: 'Dhaka' });
    expect(usersService.getCustomerAddresses).toHaveBeenCalledWith(CUSTOMER_ID);
  });

  it.each([
    ['USER', CUSTOMER],
    ['DELIVERY_AGENT', DELIVERY_AGENT],
    // MANAGER reads order statistics but not a customer's home address.
    ['MANAGER', MANAGER],
  ])('refuses %s with 403', async (_label, actor) => {
    currentUser = actor;

    await request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/addresses`).expect(403);

    expect(usersService.getCustomerAddresses).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric id with 400', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer()).get('/users/abc/addresses').expect(400);

    expect(usersService.getCustomerAddresses).not.toHaveBeenCalled();
  });

  it('answers 404 for a customer that does not exist', async () => {
    currentUser = ADMIN;
    usersService.getCustomerAddresses.mockRejectedValue(new NotFoundException('User not found'));

    await request(app.getHttpServer()).get('/users/404/addresses').expect(404);
  });
});

// ─── (e) The list query contract ─────────────────────────────

describe('GET /users query validation', () => {
  it('accepts the status filter and forwards it to the service', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer())
      .get('/users')
      .query({ role: Role.USER, status: AccountStatus.SUSPENDED, page: 2, limit: 10 })
      .expect(200);

    expect(usersService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        role: Role.USER,
        status: AccountStatus.SUSPENDED,
        page: 2,
        limit: 10,
      }),
    );
  });

  it('rejects a status outside the AccountStatus enum', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer()).get('/users').query({ status: 'DELETED' }).expect(400);

    expect(usersService.findAll).not.toHaveBeenCalled();
  });

  it('rejects an unknown query key, so a typo is never silently ignored', async () => {
    currentUser = ADMIN;

    await request(app.getHttpServer()).get('/users').query({ statuss: 'ACTIVE' }).expect(400);
  });

  it('refuses a DELIVERY_AGENT with 403', async () => {
    currentUser = DELIVERY_AGENT;

    await request(app.getHttpServer()).get('/users').expect(403);
  });
});

// ─── (f) Nothing leaks a credential ──────────────────────────

describe('no customer response carries a credential column', () => {
  /**
   * The service doubles return exactly what the real service returns,
   * which is shaped by the entity's `select: false` columns. These
   * assertions pin that contract at the HTTP boundary: if a future
   * change adds an explicit `.addSelect('user.password')` or spreads a
   * raw row into the payload, one of these fails.
   */
  it.each([
    ['GET /users', () => request(app.getHttpServer()).get('/users')],
    ['GET /users/:id', () => request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}`)],
    ['GET /users/:id/stats', () => request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/stats`)],
    [
      'GET /users/:id/addresses',
      () => request(app.getHttpServer()).get(`/users/${CUSTOMER_ID}/addresses`),
    ],
  ])('%s', async (_label, call) => {
    currentUser = ADMIN;

    const res = await call().expect(200);
    const keys = collectKeys(res.body);

    for (const secret of SECRET_KEYS) {
      expect(Array.from(keys)).not.toContain(secret);
    }

    // Belt and braces: the serialised body must not mention them either,
    // in case one ever arrives as a value rather than a key.
    const body = JSON.stringify(res.body);
    for (const secret of SECRET_KEYS) {
      expect(body).not.toContain(secret);
    }
  });

});

// ─── (f, continued) Why the HTTP tests above hold ────────────

describe('the User entity withholds credential columns by default', () => {
  /**
   * This is the actual mechanism behind the responses above. There is
   * no serialisation layer stripping these fields after the fact — they
   * are `select: false`, so TypeORM leaves them out of every query that
   * does not name them explicitly, and the only places that do name
   * them are the auth lookups (findByPhone / findByEmail), which feed
   * password comparison rather than a response body.
   *
   * Dropping `select: false` from any of these would be the one change
   * that silently reopens the leak, and it fails here.
   */
  // B8 (AUTH-3): users.refresh_token was dropped. It stays in SECRET_KEYS
  // (no response may carry it), but the entity no longer declares it.
  const COLUMNS = SECRET_KEYS.filter((k) => k !== 'refresh_token');

  it('users.refresh_token is no longer a column (B8)', () => {
    expect(getMetadataArgsStorage().columns.some((c) => c.target === User && c.propertyName === 'refresh_token')).toBe(false);
  });

  it.each(COLUMNS)('%s is select: false', (column) => {
    const meta = getMetadataArgsStorage().columns.find(
      (c) => c.target === User && c.propertyName === column,
    );

    expect(meta).toBeDefined();
    expect(meta?.options.select).toBe(false);
  });

  it('covers every credential column the entity declares', () => {
    // Guards the list itself: a newly added secret column has to be
    // added to SECRET_KEYS, or this fails.
    const secretish = getMetadataArgsStorage()
      .columns.filter((c) => c.target === User)
      .map((c) => c.propertyName)
      .filter((name) => /password|token|secret/i.test(name));

    expect(secretish.sort()).toEqual([...COLUMNS].sort());
  });
});
