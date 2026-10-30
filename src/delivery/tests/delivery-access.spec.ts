/**
 * DeliveryAccessService — the rule for who may see, follow live, or
 * move a delivery. Pure functions first, then the row → context mapping.
 * The SQL itself runs against PostgreSQL in
 * test/integration/delivery-access.int-spec.ts.
 */

import {
  DeliveryAccessContext,
  DeliveryAccessService,
  canSeeDelivery,
  canWriteLocation,
  isLiveDelivery,
} from '../delivery-access.service';
import { Role } from '../../common/enums/role.enum';
import { DeliveryStatus } from '../../common/enums/delivery-status.enum';
import { OrderStatus } from '../../common/enums/order-status.enum';

const OWNER = 1;
const STRANGER = 2;
const AGENT = 7;
const OTHER_AGENT = 8;

function ctx(over: Partial<DeliveryAccessContext> = {}): DeliveryAccessContext {
  return {
    deliveryId: 500,
    orderId: 100,
    ownerId: OWNER,
    agentId: AGENT,
    deliveryStatus: DeliveryStatus.IN_TRANSIT,
    orderStatus: OrderStatus.OUT_FOR_DELIVERY,
    ...over,
  };
}

describe('canSeeDelivery', () => {
  it.each([
    ['the order owner', OWNER, Role.USER, true],
    ['another customer', STRANGER, Role.USER, false],
    ['ADMIN', 50, Role.ADMIN, true],
    ['MANAGER', 50, Role.MANAGER, true],
    ['SUPER_ADMIN', 50, Role.SUPER_ADMIN, true],
    ['the assigned agent', AGENT, Role.DELIVERY_AGENT, true],
    ['another agent', OTHER_AGENT, Role.DELIVERY_AGENT, false],
  ])('%s → %p', (_label, sub, role, expected) => {
    expect(canSeeDelivery({ sub, role }, ctx())).toBe(expected);
  });

  it('a USER whose id equals the agent id is not treated as the agent', () => {
    expect(canSeeDelivery({ sub: AGENT, role: Role.USER }, ctx())).toBe(false);
  });

  it('an order whose owner was removed is visible to staff and the agent only', () => {
    const orphan = ctx({ ownerId: null });
    expect(canSeeDelivery({ sub: OWNER, role: Role.USER }, orphan)).toBe(false);
    expect(canSeeDelivery({ sub: 50, role: Role.ADMIN }, orphan)).toBe(true);
    expect(canSeeDelivery({ sub: AGENT, role: Role.DELIVERY_AGENT }, orphan)).toBe(true);
  });

  it('an unassigned delivery has no agent who may see it', () => {
    expect(canSeeDelivery({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx({ agentId: null }))).toBe(false);
  });
});

describe('isLiveDelivery', () => {
  it.each([DeliveryStatus.ASSIGNED, DeliveryStatus.ACCEPTED, DeliveryStatus.PICKED_UP, DeliveryStatus.IN_TRANSIT])(
    'is live while the delivery is %s',
    (deliveryStatus) => {
      expect(isLiveDelivery(ctx({ deliveryStatus }))).toBe(true);
    },
  );

  it('is not live once DELIVERED', () => {
    expect(isLiveDelivery(ctx({ deliveryStatus: DeliveryStatus.DELIVERED }))).toBe(false);
  });

  it('is not live before a delivery exists (order has no delivery row)', () => {
    expect(isLiveDelivery(ctx({ deliveryId: null, deliveryStatus: null, agentId: null }))).toBe(false);
  });

  it.each([OrderStatus.CANCELLED, OrderStatus.DELIVERED])(
    'is not live when the order is %s, whatever the delivery says',
    (orderStatus) => {
      expect(isLiveDelivery(ctx({ orderStatus }))).toBe(false);
    },
  );
});

describe('canWriteLocation', () => {
  it('the assigned agent, while live', () => {
    expect(canWriteLocation({ sub: AGENT, role: Role.DELIVERY_AGENT }, ctx())).toBe(true);
  });

  it.each([
    ['another agent', { sub: OTHER_AGENT, role: Role.DELIVERY_AGENT }],
    ['the owner', { sub: OWNER, role: Role.USER }],
    ['ADMIN', { sub: 50, role: Role.ADMIN }],
    ['SUPER_ADMIN', { sub: 50, role: Role.SUPER_ADMIN }],
  ])('not %s', (_label, user) => {
    expect(canWriteLocation(user, ctx())).toBe(false);
  });

  it('not the assigned agent once the delivery has ended', () => {
    const agent = { sub: AGENT, role: Role.DELIVERY_AGENT };
    expect(canWriteLocation(agent, ctx({ deliveryStatus: DeliveryStatus.DELIVERED }))).toBe(false);
    expect(canWriteLocation(agent, ctx({ orderStatus: OrderStatus.CANCELLED }))).toBe(false);
  });
});

describe('DeliveryAccessService lookups', () => {
  const row = {
    delivery_id: 500,
    order_id: 100,
    owner_id: OWNER,
    agent_id: AGENT,
    delivery_status: DeliveryStatus.ACCEPTED,
    order_status: OrderStatus.CONFIRMED,
  };

  it('maps a row to a context and binds the id as a parameter', async () => {
    const query = jest.fn().mockResolvedValue([row]);
    const svc = new DeliveryAccessService({ query } as never);

    await expect(svc.forDelivery(500)).resolves.toEqual({
      deliveryId: 500,
      orderId: 100,
      ownerId: OWNER,
      agentId: AGENT,
      deliveryStatus: DeliveryStatus.ACCEPTED,
      orderStatus: OrderStatus.CONFIRMED,
    });
    expect(query.mock.calls[0][1]).toEqual([500]);
    expect(query.mock.calls[0][0]).not.toContain('500');
  });

  it('returns null when nothing matches', async () => {
    const svc = new DeliveryAccessService({ query: jest.fn().mockResolvedValue([]) } as never);

    await expect(svc.forDelivery(1)).resolves.toBeNull();
    await expect(svc.forOrder(1)).resolves.toBeNull();
  });
});
