/**
 * ============================================================
 * W1 — tracking gateway: revocation and order ownership
 * ============================================================
 *
 * TrackingGateway with doubled collaborators and a fake socket. Covers
 * GAP-10 (a logged-out token must not connect, nor subscribe on a
 * socket that outlived its session) and GAP-11 (a caller may follow
 * only an order they are allowed to see).
 */

// @nestjs/cache-manager is ESM-only and arrives through TokenBlacklistService.
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { TrackingGateway } from '../tracking.gateway';
import { DeliveryAccessService } from '../../delivery/delivery-access.service';
import { Role } from '../../common/enums/role.enum';
import { DeliveryStatus } from '../../common/enums/delivery-status.enum';
import { OrderStatus } from '../../common/enums/order-status.enum';

const OWNER_ID = 1;
const STRANGER_ID = 2;
const AGENT_ID = 7;
const OTHER_AGENT_ID = 8;
const ORDER_ID = 100;
const DELIVERY_ID = 500;
const SID = '7b1c5e2a-0000-4000-8000-000000000001';

interface Fixture {
  deliveryStatus: DeliveryStatus;
  orderStatus: OrderStatus;
}

/**
 * ORDER_ID belongs to OWNER_ID; DELIVERY_ID is its delivery, assigned to
 * AGENT_ID. The real DeliveryAccessService runs; only the SQL round-trip
 * is stubbed, answering for those two ids and nothing else.
 */
function build(
  opts: { blacklisted?: boolean; sessionActive?: boolean; sunsetAt?: string } & Partial<Fixture> = {},
) {
  const fixture: Fixture = {
    deliveryStatus: opts.deliveryStatus ?? DeliveryStatus.IN_TRANSIT,
    orderStatus: opts.orderStatus ?? OrderStatus.OUT_FOR_DELIVERY,
  };
  const row = {
    delivery_id: DELIVERY_ID,
    order_id: ORDER_ID,
    owner_id: OWNER_ID,
    agent_id: AGENT_ID,
    delivery_status: fixture.deliveryStatus,
    order_status: fixture.orderStatus,
  };
  const deliveryRepo = {
    query: jest.fn((sql: string, params: number[]) => {
      const byOrder = sql.includes('FROM "orders" o');
      const hit = byOrder ? params[0] === ORDER_ID : params[0] === DELIVERY_ID;
      return Promise.resolve(hit ? [row] : []);
    }),
  };

  const trackingLogRepo = {
    create: jest.fn((v: object) => v),
    save: jest.fn((v: object) => Promise.resolve(v)),
  };
  const emit = jest.fn();
  const jwtService = { verifyAsync: jest.fn() };
  const sessionsService = { isSessionActive: jest.fn().mockResolvedValue(opts.sessionActive ?? true) };
  const blacklist = { isBlacklisted: jest.fn().mockResolvedValue(opts.blacklisted ?? false) };

  const gateway = new TrackingGateway(
    trackingLogRepo as never,
    new DeliveryAccessService(deliveryRepo as never),
    jwtService as never,
    // Key-aware: only JWT_SECRET is set; LEGACY_TOKEN_SUNSET_AT is unset (B2).
    {
      get: jest.fn((key: string) =>
        key === 'JWT_SECRET' ? 'access-secret' : key === 'LEGACY_TOKEN_SUNSET_AT' ? opts.sunsetAt : undefined,
      ),
    } as never,
    sessionsService as never,
    blacklist as never,
  );
  const to = jest.fn(() => ({ emit }));
  gateway.server = { to } as never;

  return { gateway, jwtService, sessionsService, blacklist, trackingLogRepo, to, emit };
}

function fakeSocket(token = 'Bearer t') {
  return {
    id: 'sock-1',
    handshake: { headers: { authorization: token }, auth: {} },
    data: {} as Record<string, unknown>,
    join: jest.fn(),
    disconnect: jest.fn(),
  };
}

type Socketish = ReturnType<typeof fakeSocket>;

async function connectAs(
  ctx: ReturnType<typeof build>,
  payload: { sub: number; role: Role; sid?: string; jti?: string },
): Promise<Socketish> {
  ctx.jwtService.verifyAsync.mockResolvedValue({ phone: '01700000000', ...payload });
  const socket = fakeSocket();
  await ctx.gateway.handleConnection(socket as never);
  return socket;
}

const track = (ctx: ReturnType<typeof build>, socket: Socketish, orderId: unknown) =>
  ctx.gateway.handleTrackOrder(socket as never, { orderId } as never);

// ═══════════════════════════════════════════════════════════════
// Handshake (GAP-10)
// ═══════════════════════════════════════════════════════════════

describe('TrackingGateway.handleConnection', () => {
  it('accepts a valid, live token and keeps only sub/role/sid/jti on the socket', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });

    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.data.user).toEqual({ sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });
  });

  it('refuses a logged-out token: its jti is blacklisted', async () => {
    const ctx = build({ blacklisted: true });
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });

    expect(ctx.blacklist.isBlacklisted).toHaveBeenCalledWith('j1');
    expect(socket.disconnect).toHaveBeenCalled();
    expect(socket.data.user).toBeUndefined();
  });

  it('refuses a token whose session has been revoked', async () => {
    const ctx = build({ sessionActive: false });
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });

    expect(ctx.sessionsService.isSessionActive).toHaveBeenCalledWith(SID);
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('refuses a token with a bad signature', async () => {
    const ctx = build();
    ctx.jwtService.verifyAsync.mockRejectedValue(new Error('invalid signature'));
    const socket = fakeSocket();

    await ctx.gateway.handleConnection(socket as never);

    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('refuses a connection with no token', async () => {
    const ctx = build();
    const socket = fakeSocket('');

    await ctx.gateway.handleConnection(socket as never);

    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('still accepts a legacy token without sid, as HTTP does until the B2 sunset', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, jti: 'j1' });

    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(ctx.sessionsService.isSessionActive).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
// track_order (GAP-11)
// ═══════════════════════════════════════════════════════════════

describe('TrackingGateway.handleTrackOrder', () => {
  it('lets the customer who owns the order join its room', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID });

    const res = await track(ctx, socket, ORDER_ID);

    expect(res).toEqual({ event: 'tracking_started', data: { orderId: ORDER_ID } });
    expect(socket.join).toHaveBeenCalledWith(`order_${ORDER_ID}`);
  });

  it('refuses another customer\'s order and does not join', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: STRANGER_ID, role: Role.USER, sid: SID });

    const res = await track(ctx, socket, ORDER_ID);

    expect(res).toEqual({ event: 'error', data: { message: 'Order not found' } });
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('gives the same answer for an order that does not exist (no id probing)', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: STRANGER_ID, role: Role.USER, sid: SID });

    const missing = await track(ctx, socket, 99999);
    const notMine = await track(ctx, socket, ORDER_ID);

    expect(missing).toEqual(notMine);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it.each([Role.ADMIN, Role.MANAGER, Role.SUPER_ADMIN])('lets %s follow any order', async (role) => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: 50, role, sid: SID });

    await track(ctx, socket, ORDER_ID);

    expect(socket.join).toHaveBeenCalledWith(`order_${ORDER_ID}`);
  });

  it('lets the delivery agent assigned to the order follow it', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: AGENT_ID, role: Role.DELIVERY_AGENT, sid: SID });

    await track(ctx, socket, ORDER_ID);

    expect(socket.join).toHaveBeenCalledWith(`order_${ORDER_ID}`);
  });

  it('refuses a delivery agent who is not assigned to the order', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OTHER_AGENT_ID, role: Role.DELIVERY_AGENT, sid: SID });

    const res = await track(ctx, socket, ORDER_ID);

    expect(res).toEqual({ event: 'error', data: { message: 'Order not found' } });
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('stops a socket that outlived its session: logout between connect and subscribe', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });

    ctx.sessionsService.isSessionActive.mockResolvedValue(false); // the user logs out
    const res = await track(ctx, socket, ORDER_ID);

    expect(res).toEqual({ event: 'error', data: { message: 'Session is no longer valid' } });
    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('stops a socket whose token was blacklisted after it connected', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, jti: 'j1' });

    ctx.blacklist.isBlacklisted.mockResolvedValue(true);
    await track(ctx, socket, ORDER_ID);

    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('refuses a socket that never completed the handshake', async () => {
    const ctx = build();
    const socket = fakeSocket(); // handleConnection never ran

    await track(ctx, socket, ORDER_ID);

    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it.each([[undefined], ['abc'], [0], [-5], [1.5]])('rejects orderId %p without a lookup', async (bad) => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID });

    const res = await track(ctx, socket, bad);

    expect(res).toEqual({ event: 'error', data: { message: 'Invalid payload' } });
    expect(socket.join).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
// update_location — assignment, status, coordinates
// ═══════════════════════════════════════════════════════════════

describe('TrackingGateway.handleLocationUpdate', () => {
  const send = (ctx: ReturnType<typeof build>, socket: Socketish, body: Record<string, unknown>) =>
    ctx.gateway.handleLocationUpdate(socket as never, body as never);

  const asAgent = (ctx: ReturnType<typeof build>, sub = AGENT_ID) =>
    connectAs(ctx, { sub, role: Role.DELIVERY_AGENT, sid: SID });

  /** Nothing was written and nothing was broadcast. */
  function expectNoEffect(ctx: ReturnType<typeof build>) {
    expect(ctx.trackingLogRepo.save).not.toHaveBeenCalled();
    expect(ctx.emit).not.toHaveBeenCalled();
  }

  it('the assigned agent can send a location: it is logged and broadcast to its own order', async () => {
    const ctx = build();
    const socket = await asAgent(ctx);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 23.81, longitude: 90.41 });

    expect(res).toEqual({ event: 'location_saved' });
    expect(ctx.trackingLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ delivery: { id: DELIVERY_ID }, latitude: 23.81, longitude: 90.41 }),
    );
    expect(ctx.to).toHaveBeenCalledWith(`order_${ORDER_ID}`);
    expect(ctx.emit).toHaveBeenCalledWith('location_update', expect.objectContaining({ latitude: 23.81 }));
  });

  it('an agent assigned to a different delivery cannot send — nothing logged, nothing broadcast', async () => {
    const ctx = build();
    const socket = await asAgent(ctx, OTHER_AGENT_ID);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 23.81, longitude: 90.41 });

    expect(res).toEqual({
      event: 'error',
      data: { message: 'Not allowed to update the location of this delivery' },
    });
    expectNoEffect(ctx);
  });

  it('cannot push a position into another order\'s room by sending a different orderId', async () => {
    const ctx = build();
    const socket = await asAgent(ctx);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, orderId: 999, latitude: 1, longitude: 1 });

    expect(res).toEqual({ event: 'error', data: { message: 'Delivery does not belong to that order' } });
    expectNoEffect(ctx);
  });

  it('accepts a matching orderId (the old payload shape still works)', async () => {
    const ctx = build();
    const socket = await asAgent(ctx);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, orderId: ORDER_ID, latitude: 1, longitude: 1 });

    expect(res).toEqual({ event: 'location_saved' });
  });

  it('a delivery that does not exist is refused without a write', async () => {
    const ctx = build();
    const socket = await asAgent(ctx);

    await send(ctx, socket, { deliveryId: 4242, latitude: 1, longitude: 1 });

    expectNoEffect(ctx);
  });

  it.each([Role.USER, Role.ADMIN, Role.MANAGER, Role.SUPER_ADMIN])(
    '%s cannot send a location, even for an order they may watch',
    async (role) => {
      const ctx = build();
      const socket = await connectAs(ctx, { sub: OWNER_ID, role, sid: SID });

      const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 1, longitude: 1 });

      expect(res).toEqual({
        event: 'error',
        data: { message: 'Unauthorized: Only delivery agents can update location' },
      });
      expectNoEffect(ctx);
    },
  );

  it.each([
    ['delivery DELIVERED', { deliveryStatus: DeliveryStatus.DELIVERED }],
    ['order CANCELLED', { orderStatus: OrderStatus.CANCELLED }],
    ['order DELIVERED', { orderStatus: OrderStatus.DELIVERED }],
  ])('refuses once tracking has ended (%s)', async (_label, fixture) => {
    const ctx = build(fixture);
    const socket = await asAgent(ctx);

    await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 1, longitude: 1 });

    expectNoEffect(ctx);
  });

  it.each([DeliveryStatus.ASSIGNED, DeliveryStatus.ACCEPTED, DeliveryStatus.PICKED_UP, DeliveryStatus.IN_TRANSIT])(
    'accepts while the delivery is %s',
    async (deliveryStatus) => {
      const ctx = build({ deliveryStatus });
      const socket = await asAgent(ctx);

      const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 1, longitude: 1 });

      expect(res).toEqual({ event: 'location_saved' });
    },
  );

  it.each([
    ['latitude 0 (the equator)', 0, 90.41],
    ['longitude 0 (the prime meridian)', 23.81, 0],
    ['both 0', 0, 0],
    ['the bounds', -90, 180],
  ])('accepts %s', async (_label, latitude, longitude) => {
    const ctx = build();
    const socket = await asAgent(ctx);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude, longitude });

    expect(res).toEqual({ event: 'location_saved' });
    expect(ctx.trackingLogRepo.save).toHaveBeenCalledWith(expect.objectContaining({ latitude, longitude }));
  });

  it.each([
    ['latitude 90.0001', 90.0001, 1],
    ['latitude -91', -91, 1],
    ['longitude 180.5', 1, 180.5],
    ['longitude -181', 1, -181],
    ['a string latitude', '23.8', 1],
    ['NaN', Number.NaN, 1],
    ['Infinity', 1, Number.POSITIVE_INFINITY],
    ['missing longitude', 1, undefined],
    ['null latitude', null, 1],
  ])('rejects %s without a write', async (_label, latitude, longitude) => {
    const ctx = build();
    const socket = await asAgent(ctx);

    const res = await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude, longitude });

    expect(res).toEqual({ event: 'error', data: { message: 'Invalid coordinates' } });
    expectNoEffect(ctx);
  });

  it('a socket whose session was revoked cannot send, and is disconnected', async () => {
    const ctx = build();
    const socket = await asAgent(ctx);
    ctx.sessionsService.isSessionActive.mockResolvedValue(false);

    await send(ctx, socket, { deliveryId: DELIVERY_ID, latitude: 1, longitude: 1 });

    expect(socket.disconnect).toHaveBeenCalled();
    expectNoEffect(ctx);
  });
});

// ═══════════════════════════════════════════════════════════════
// B2 — the handshake applies the same token-shape rule as the guard
// ═══════════════════════════════════════════════════════════════

describe('TrackingGateway.handleConnection — B2 token shape', () => {
  const PAST = '2020-01-01T00:00:00Z';

  it('a refresh-typed token cannot open a socket', async () => {
    const ctx = build();
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, typ: 'refresh' } as never);
    expect(socket.disconnect).toHaveBeenCalled();
    expect(socket.data.user).toBeUndefined();
  });

  it('a modern access token connects after the sunset', async () => {
    const ctx = build({ sunsetAt: PAST });
    const socket = await connectAs(ctx, { sub: OWNER_ID, role: Role.USER, sid: SID, typ: 'access' } as never);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it.each([
    ['pre-B2 (sid, no typ)', { sid: SID }],
    ['sid-less legacy', {}],
  ])('%s: connects before the sunset, refused after it', async (_l, extra) => {
    const before = build();
    const s1 = await connectAs(before, { sub: OWNER_ID, role: Role.USER, ...extra } as never);
    expect(s1.disconnect).not.toHaveBeenCalled();

    const after = build({ sunsetAt: PAST });
    const s2 = await connectAs(after, { sub: OWNER_ID, role: Role.USER, ...extra } as never);
    expect(s2.disconnect).toHaveBeenCalled();
  });
});
