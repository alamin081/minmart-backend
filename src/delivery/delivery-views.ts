import { Delivery } from './entities/delivery.entity';
import { DeliveryStatus } from '../common/enums/delivery-status.enum';

/**
 * A delivery as the order's owner sees it (T0, ACR-010).
 *
 * The rider is reduced to `{ full_name }`: the customer needs to know who
 * is coming, not the rider's account (id, email, phone, address, role,
 * status). Whether the rider's phone is shown is an owner decision
 * (ACR-010); adding it later is additive. Internal `notes` stay staff-only.
 * `order` is the customer's own order and is returned as loaded.
 */
export interface CustomerDeliveryView {
  id: number;
  status: DeliveryStatus;
  assigned_at: Date | null;
  accepted_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  created_at: Date;
  updated_at: Date;
  order: Delivery['order'];
  agent: { full_name: string | null } | null;
}

export function toCustomerDelivery(delivery: Delivery): CustomerDeliveryView {
  return {
    id: delivery.id,
    status: delivery.status,
    assigned_at: delivery.assigned_at ?? null,
    accepted_at: delivery.accepted_at ?? null,
    picked_up_at: delivery.picked_up_at ?? null,
    delivered_at: delivery.delivered_at ?? null,
    created_at: delivery.created_at,
    updated_at: delivery.updated_at,
    order: delivery.order,
    agent: delivery.agent ? { full_name: delivery.agent.full_name ?? null } : null,
  };
}
