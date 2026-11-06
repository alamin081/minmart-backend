import { Order } from './entities/order.entity';
import { toCustomerPayment } from '../payments/payment-views';

/**
 * An order as its owner sees it (T0, audit E9 / ACR-010).
 *
 * - `status_history[].changed_by` is reduced to `{ role }`: the customer
 *   learns that staff or a rider changed the status, never who (no name,
 *   phone, email or id).
 * - `payment` is the customer projection (no raw gateway data).
 *
 * Everything else is the customer's own data and is returned unchanged.
 * cost_price on `items[].variant` is removed response-wide by
 * CustomerViewInterceptor.
 */
export function toCustomerOrder(order: Order): Order {
  return {
    ...order,
    status_history: order.status_history?.map((h) => ({
      ...h,
      changed_by: h.changed_by ? { role: h.changed_by.role } : null,
    })),
    payment: order.payment ? toCustomerPayment(order.payment) : order.payment,
  } as unknown as Order;
}
