/**
 * ============================================================
 * Tracking security — HTTP
 * ============================================================
 *
 * Boots the real TrackingController and DeliveryController with the
 * real RolesGuard, the real DeliveryAccessService and the global
 * ValidationPipe exactly as main.ts configures it. Only the database
 * round-trips are doubles. No database, no network.
 *
 *   GET  /tracking/:deliveryId/live     owner · staff · assigned agent, live only
 *   GET  /tracking/:deliveryId/history  owner · staff · assigned agent
 *   POST /tracking/:deliveryId/update   assigned DELIVERY_AGENT, live only, valid coordinates
 *   GET  /deliveries/order/:orderId     owner · staff · assigned agent
 *
 * The WebSocket side (update_location) is covered in
 * src/tracking/tests/tracking-gateway.spec.ts.
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';

import { TrackingController } from '../src/tracking/tracking.controller';
import { TrackingLog } from '../src/tracking/entities/tracking-log.entity';
import { DeliveryController } from '../src/delivery/delivery.controller';
import { DeliveryService } from '../src/delivery/delivery.service';
import { DeliveryAccessService } from '../src/delivery/delivery-access.service';
import { Delivery } from '../src/delivery/entities/delivery.entity';
import { Role } from '../src/common/enums/role.enum';
import { DeliveryStatus } from '../src/common/enums/delivery-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';

// ─── Fixtures ────────────────────────────────────────────────

const OWNER: JwtPayload = { sub: 1, phone: '01700000001', role: Role.USER };
const STRANGER: JwtPayload = { sub: 2, phone: '01700000002', role: Role.USER };
const ADMIN: JwtPayload = { sub: 9, phone: '01700000009', role: Role.ADMIN };
const MANAGER: JwtPayload = { sub: 10, phone: '01700000010', role: Role.MANAGER };
const AGENT: JwtPayload = { sub: 7, phone: '01700000007', role: Role.DELIVERY_AGENT };
const OTHER_AGENT: JwtPayload = { sub: 8, phone: '01700000008', role: Role.DELIVERY_AGENT };

const ORDER_ID = 100;
const DELIVERY_ID = 500;
const MISSING = 4242;

let currentUser: JwtPayload;
let deliveryStatus: DeliveryStatus;
let orderStatus: OrderStatus;

const LOG = { id: 1, latitude: 23.81, longitude: 90.41, timestamp: '2026-10-29T10:00:00.000Z' };

const trackingLogRepo = {
  create: jest.fn((v: object) => v),
  save: jest.fn((v: object) => Promise.resolve({ id: 99, ...v })),
  findOne: jest.fn(() => Promise.resolve(LOG)),
  find: jest.fn(() => Promise.resolve([LOG])),
};

/** Answers DeliveryAccessService's two lookups for ORDER_ID / DELIVERY_ID only. */
const deliveryRepo = {
  query: jest.fn((sql: string, params: number[]) => {
    const byOrder = sql.includes('FROM "orders" o');
    const hit = byOrder ? params[0] === ORDER_ID : params[0] === DELIVERY_ID;
    return Promise.resolve(
      hit
        ? [{
            delivery_id: DELIVERY_ID,
            order_id: ORDER_ID,
            owner_id: OWNER.sub,
            agent_id: AGENT.sub,
            delivery_status: deliveryStatus,
            order_status: orderStatus,
          }]
        : [],
    );
  }),
};

const deliveryService = {
  getByOrderId: jest.fn(() => Promise.resolve({ id: DELIVERY_ID, status: deliveryStatus })),
};

// ─── App ─────────────────────────────────────────────────────

let app: INestApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [TrackingController, DeliveryController],
    providers: [
      DeliveryAccessService,
      { provide: getRepositoryToken(Delivery), useValue: deliveryRepo },
      { provide: getRepositoryToken(TrackingLog), useValue: trackingLogRepo },
      { provide: DeliveryService, useValue: deliveryService },
    ],
  }).compile();

  app = moduleRef.createNestApplication();
  // JwtAuthGuard is a global APP_GUARD in production and is not loaded
  // here; it is replaced by attaching the authenticated user directly.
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

afterAll(() => app.close());

beforeEach(() => {
  jest.clearAllMocks();
  currentUser = OWNER;
  deliveryStatus = DeliveryStatus.IN_TRANSIT;
  orderStatus = OrderStatus.OUT_FOR_DELIVERY;
});

const http = () => request(app.getHttpServer());
const post = (body: unknown, id = DELIVERY_ID) => http().post(`/tracking/${id}/update`).send(body as object);

// ═══════════════════════════════════════════════════════════════
// POST /tracking/:deliveryId/update
// ═══════════════════════════════════════════════════════════════

describe('POST /tracking/:deliveryId/update', () => {
  it('(1) the assigned agent can send a location for their delivery', async () => {
    currentUser = AGENT;

    await post({ latitude: 23.81, longitude: 90.41 }).expect(201);

    expect(trackingLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ delivery: { id: DELIVERY_ID }, latitude: 23.81, longitude: 90.41 }),
    );
  });

  it('(2)(8) an agent of another delivery is refused with 403 and nothing is logged', async () => {
    currentUser = OTHER_AGENT;

    await post({ latitude: 23.81, longitude: 90.41 }).expect(403);

    expect(trackingLogRepo.save).not.toHaveBeenCalled();
  });

  it('(8) a delivery that does not exist: the same 403, nothing logged', async () => {
    currentUser = AGENT;

    await post({ latitude: 1, longitude: 1 }, MISSING).expect(403);

    expect(trackingLogRepo.save).not.toHaveBeenCalled();
  });

  it.each([
    ['delivery DELIVERED', DeliveryStatus.DELIVERED, OrderStatus.DELIVERED],
    // The delivery row alone must end tracking, even while the order still reads open.
    ['delivery DELIVERED, order still OUT_FOR_DELIVERY', DeliveryStatus.DELIVERED, OrderStatus.OUT_FOR_DELIVERY],
    ['order CANCELLED', DeliveryStatus.ASSIGNED, OrderStatus.CANCELLED],
  ])('(8) once tracking has ended (%s) even the assigned agent is refused', async (_l, ds, os) => {
    currentUser = AGENT;
    deliveryStatus = ds;
    orderStatus = os;

    await post({ latitude: 1, longitude: 1 }).expect(403);

    expect(trackingLogRepo.save).not.toHaveBeenCalled();
  });

  it.each([OWNER, ADMIN])('a non-agent (%p) is refused by RolesGuard before anything runs', async (user) => {
    currentUser = user;

    await post({ latitude: 1, longitude: 1 }).expect(403);

    expect(deliveryRepo.query).not.toHaveBeenCalled();
    expect(trackingLogRepo.save).not.toHaveBeenCalled();
  });

  it.each([
    ['latitude 0', { latitude: 0, longitude: 90.41 }],
    ['longitude 0', { latitude: 23.81, longitude: 0 }],
    ['both 0', { latitude: 0, longitude: 0 }],
    ['the bounds', { latitude: 90, longitude: -180 }],
    ['numeric strings (implicit conversion)', { latitude: '23.81', longitude: '90.41' }],
  ])('(6) accepts %s', async (_l, body) => {
    currentUser = AGENT;

    await post(body).expect(201);

    expect(trackingLogRepo.save).toHaveBeenCalledTimes(1);
  });

  it('(6) stores latitude 0 as 0, not as a missing value', async () => {
    currentUser = AGENT;

    await post({ latitude: 0, longitude: 90.41 }).expect(201);

    expect(trackingLogRepo.save).toHaveBeenCalledWith(expect.objectContaining({ latitude: 0 }));
  });

  it.each([
    ['latitude 91', { latitude: 91, longitude: 1 }],
    ['latitude -90.5', { latitude: -90.5, longitude: 1 }],
    ['longitude 181', { latitude: 1, longitude: 181 }],
    ['longitude -180.01', { latitude: 1, longitude: -180.01 }],
    ['a non-numeric string', { latitude: 'abc', longitude: 1 }],
    ['null', { latitude: null, longitude: 1 }],
    ['missing latitude', { longitude: 1 }],
    ['missing longitude', { latitude: 1 }],
    ['an unexpected field', { latitude: 1, longitude: 1, deliveryId: 1 }],
    ['an empty body', {}],
  ])('(7)(8) rejects %s with 400 and logs nothing', async (_l, body) => {
    currentUser = AGENT;

    await post(body).expect(400);

    expect(trackingLogRepo.save).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
// GET /tracking/:deliveryId/live and /history
// ═══════════════════════════════════════════════════════════════

describe('GET /tracking/:deliveryId/live', () => {
  it('(3) the order owner sees the live location of an active delivery', async () => {
    const res = await http().get(`/tracking/${DELIVERY_ID}/live`).expect(200);
    expect(res.body).toMatchObject({ latitude: LOG.latitude });
  });

  it.each([['ADMIN', ADMIN], ['MANAGER', MANAGER], ['the assigned agent', AGENT]])(
    '%s sees it too',
    async (_l, user) => {
      currentUser = user;
      await http().get(`/tracking/${DELIVERY_ID}/live`).expect(200);
    },
  );

  it.each([['(4) another customer', STRANGER], ['another agent', OTHER_AGENT]])(
    '%s gets 404 and no location is read',
    async (_l, user) => {
      currentUser = user;

      await http().get(`/tracking/${DELIVERY_ID}/live`).expect(404);

      expect(trackingLogRepo.findOne).not.toHaveBeenCalled();
    },
  );

  it('an unknown delivery gives the same 404 as someone else\'s', async () => {
    currentUser = STRANGER;
    const notMine = await http().get(`/tracking/${DELIVERY_ID}/live`).expect(404);
    const missing = await http().get(`/tracking/${MISSING}/live`).expect(404);
    expect(missing.body.message).toEqual(notMine.body.message);
  });

  it.each([DeliveryStatus.ASSIGNED, DeliveryStatus.ACCEPTED, DeliveryStatus.PICKED_UP, DeliveryStatus.IN_TRANSIT])(
    'is shown while the delivery is %s',
    async (status) => {
      deliveryStatus = status;
      await http().get(`/tracking/${DELIVERY_ID}/live`).expect(200);
      expect(trackingLogRepo.findOne).toHaveBeenCalled();
    },
  );

  it.each([
    ['delivery DELIVERED', DeliveryStatus.DELIVERED, OrderStatus.DELIVERED],
    // The delivery row alone must end tracking, even while the order still reads open.
    ['delivery DELIVERED, order still OUT_FOR_DELIVERY', DeliveryStatus.DELIVERED, OrderStatus.OUT_FOR_DELIVERY],
    ['order CANCELLED', DeliveryStatus.ASSIGNED, OrderStatus.CANCELLED],
  ])('is NOT exposed once tracking has ended (%s), even to the owner', async (_l, ds, os) => {
    deliveryStatus = ds;
    orderStatus = os;

    const res = await http().get(`/tracking/${DELIVERY_ID}/live`).expect(200);

    expect(res.body).not.toHaveProperty('latitude');
    expect(trackingLogRepo.findOne).not.toHaveBeenCalled();
  });
});

describe('GET /tracking/:deliveryId/history', () => {
  it('(3) the order owner sees the history', async () => {
    const res = await http().get(`/tracking/${DELIVERY_ID}/history`).expect(200);
    expect(res.body).toHaveLength(1);
  });

  it('remains available after the delivery is completed', async () => {
    deliveryStatus = DeliveryStatus.DELIVERED;
    orderStatus = OrderStatus.DELIVERED;

    await http().get(`/tracking/${DELIVERY_ID}/history`).expect(200);
  });

  it.each([['ADMIN', ADMIN], ['the assigned agent', AGENT]])('%s sees it', async (_l, user) => {
    currentUser = user;
    await http().get(`/tracking/${DELIVERY_ID}/history`).expect(200);
  });

  it.each([['(5) another customer', STRANGER], ['another agent', OTHER_AGENT]])(
    '%s gets 404 and no history is read',
    async (_l, user) => {
      currentUser = user;

      await http().get(`/tracking/${DELIVERY_ID}/history`).expect(404);

      expect(trackingLogRepo.find).not.toHaveBeenCalled();
    },
  );
});

// ═══════════════════════════════════════════════════════════════
// GET /deliveries/order/:orderId (A3)
// ═══════════════════════════════════════════════════════════════

describe('GET /deliveries/order/:orderId', () => {
  it.each([['the owner', OWNER], ['ADMIN', ADMIN], ['the assigned agent', AGENT]])(
    '%s gets the delivery',
    async (_l, user) => {
      currentUser = user;
      await http().get(`/deliveries/order/${ORDER_ID}`).expect(200);
      expect(deliveryService.getByOrderId).toHaveBeenCalledWith(ORDER_ID);
    },
  );

  it.each([['another customer', STRANGER], ['another agent', OTHER_AGENT]])(
    '%s gets 404 and the service is never asked',
    async (_l, user) => {
      currentUser = user;

      await http().get(`/deliveries/order/${ORDER_ID}`).expect(404);

      expect(deliveryService.getByOrderId).not.toHaveBeenCalled();
    },
  );

  it('an unknown order gives the same 404', async () => {
    currentUser = STRANGER;
    await http().get(`/deliveries/order/${MISSING}`).expect(404);
    expect(deliveryService.getByOrderId).not.toHaveBeenCalled();
  });
});
