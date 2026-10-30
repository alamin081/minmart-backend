/**
 * Response of GET /users/:id/stats.
 *
 * Reconstructed from its consumers (UsersService.getCustomerStats,
 * customer-stats.service.spec.ts, customers-access.e2e-spec.ts) after
 * the original file was overwritten; the field set and types are
 * exactly what those three require, the prose is new.
 *
 * Three different populations are counted here, deliberately:
 *
 *   - `total_orders` and `cancelled_orders` count orders of every
 *     status — "how many times has this person ordered" is a question
 *     about behaviour, and a cancellation is still an order placed.
 *   - `total_spent` and `average_order_value` cover DELIVERED orders
 *     only: money that actually arrived.
 *   - `pending_amount` covers the in-flight statuses (PENDING,
 *     CONFIRMED, PROCESSING, OUT_FOR_DELIVERY): money still expected.
 *
 * So `total_spent / average_order_value` is the DELIVERED count, which
 * is lower than `total_orders` whenever anything is cancelled or still
 * in flight. That is intended, not a rounding artefact.
 */
export interface CustomerStats {
  /** Every order placed, every status included. */
  total_orders: number;
  /** How many of `total_orders` were cancelled. */
  cancelled_orders: number;
  /** Sum of final_amount over DELIVERED orders. 0 when there are none. */
  total_spent: number;
  /** total_spent divided by the DELIVERED order count, to two places. 0 when there are none. */
  average_order_value: number;
  /** Sum of final_amount over in-flight orders — expected, not yet earned. */
  pending_amount: number;
  /** created_at of the earliest non-CANCELLED order. null when there is none. */
  first_order_at: Date | null;
  /** created_at of the latest non-CANCELLED order. null when there is none. */
  last_order_at: Date | null;
}
