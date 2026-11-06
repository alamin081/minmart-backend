/**
 * ============================================================
 * DeliveryAccessService — who may see or move a delivery
 * ============================================================
 *
 * One definition, used by every route that exposes a delivery or its
 * location: GET /deliveries/order/:orderId, the tracking REST endpoints
 * and the tracking WebSocket gateway. Two copies of this rule would
 * drift; this is the only one.
 *
 *   see      — the order's owner, staff (SUPER_ADMIN / ADMIN / MANAGER,
 *              via canAccessOwnedResource, the same rule as the HTTP
 *              order endpoints), or the delivery agent assigned to it.
 *   live     — "see", and the delivery is in progress: delivery status
 *              ASSIGNED / ACCEPTED / PICKED_UP / IN_TRANSIT, and the
 *              order is neither CANCELLED nor DELIVERED.
 *   write    — only the assigned DELIVERY_AGENT, and only while live.
 *              Once a delivery is finished, the agent's position stops
 *              reaching the customer.
 *
 * The statuses are the existing DeliveryStatus / OrderStatus enums; no
 * status is invented here.
 */

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Delivery } from './entities/delivery.entity';
import { DeliveryStatus } from '../common/enums/delivery-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { Role } from '../common/enums/role.enum';
import { canAccessOwnedResource } from '../common/helpers/ownership.helper';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

/** The two claims every decision here needs. */
export type DeliveryRequester = Pick<JwtPayload, 'sub' | 'role'>;

/** A delivery and the order it belongs to, as the access rules need them. */
export interface DeliveryAccessContext {
  deliveryId: number | null;
  orderId: number;
  /** orders.user_id — null when the owner's account was removed. */
  ownerId: number | null;
  /** deliveries.agent_id — null before assignment or after the agent was removed. */
  agentId: number | null;
  deliveryStatus: DeliveryStatus | null;
  orderStatus: OrderStatus;
}

/** Delivery statuses during which there is a live position to show. */
export const LIVE_DELIVERY_STATUSES: readonly DeliveryStatus[] = [
  DeliveryStatus.ASSIGNED,
  DeliveryStatus.ACCEPTED,
  DeliveryStatus.PICKED_UP,
  DeliveryStatus.IN_TRANSIT,
];

/** Order statuses that end tracking whatever the delivery row says. */
const FINISHED_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.DELIVERED,
];

// ─── Pure rules ──────────────────────────────────────────────

/** Owner, staff, or the agent assigned to this delivery. */
export function canSeeDelivery(user: DeliveryRequester, ctx: DeliveryAccessContext): boolean {
  if (canAccessOwnedResource({ requesterId: user.sub, requesterRole: user.role, ownerId: ctx.ownerId })) {
    return true;
  }
  return isAssignedAgent(user, ctx);
}

/** A delivery is live while it is under way and its order is still open. */
export function isLiveDelivery(ctx: DeliveryAccessContext): boolean {
  return (
    ctx.deliveryStatus !== null &&
    LIVE_DELIVERY_STATUSES.includes(ctx.deliveryStatus) &&
    !FINISHED_ORDER_STATUSES.includes(ctx.orderStatus)
  );
}

/** Only the assigned agent, and only while the delivery is live. */
export function canWriteLocation(user: DeliveryRequester, ctx: DeliveryAccessContext): boolean {
  return isAssignedAgent(user, ctx) && isLiveDelivery(ctx);
}

/** The caller is the rider assigned to this delivery. */
export function isAssignedAgent(user: DeliveryRequester, ctx: DeliveryAccessContext): boolean {
  return (
    user.role === Role.DELIVERY_AGENT &&
    typeof user.sub === 'number' &&
    ctx.agentId !== null &&
    ctx.agentId === user.sub
  );
}

// ─── Lookups ─────────────────────────────────────────────────

interface ContextRow {
  delivery_id: number | null;
  order_id: number;
  owner_id: number | null;
  agent_id: number | null;
  delivery_status: DeliveryStatus | null;
  order_status: OrderStatus;
}

function toContext(row: ContextRow | undefined): DeliveryAccessContext | null {
  if (!row) return null;
  return {
    deliveryId: row.delivery_id,
    orderId: row.order_id,
    ownerId: row.owner_id,
    agentId: row.agent_id,
    deliveryStatus: row.delivery_status,
    orderStatus: row.order_status,
  };
}

@Injectable()
export class DeliveryAccessService {
  constructor(
    @InjectRepository(Delivery)
    private readonly deliveryRepo: Repository<Delivery>,
  ) {}

  /** Context for a delivery id, or null when there is no such delivery. */
  async forDelivery(deliveryId: number): Promise<DeliveryAccessContext | null> {
    const rows: ContextRow[] = await this.deliveryRepo.query(
      `SELECT d."id"      AS "delivery_id",
              d."order_id" AS "order_id",
              o."user_id"  AS "owner_id",
              d."agent_id" AS "agent_id",
              d."status"   AS "delivery_status",
              o."status"   AS "order_status"
         FROM "deliveries" d
         JOIN "orders" o ON o."id" = d."order_id"
        WHERE d."id" = $1`,
      [deliveryId],
    );
    return toContext(rows[0]);
  }

  /**
   * Context for an order id, or null when there is no such order. The
   * delivery fields are null when the order has no delivery yet.
   */
  async forOrder(orderId: number): Promise<DeliveryAccessContext | null> {
    const rows: ContextRow[] = await this.deliveryRepo.query(
      `SELECT d."id"      AS "delivery_id",
              o."id"       AS "order_id",
              o."user_id"  AS "owner_id",
              d."agent_id" AS "agent_id",
              d."status"   AS "delivery_status",
              o."status"   AS "order_status"
         FROM "orders" o
         LEFT JOIN "deliveries" d ON d."order_id" = o."id"
        WHERE o."id" = $1`,
      [orderId],
    );
    return toContext(rows[0]);
  }
}
