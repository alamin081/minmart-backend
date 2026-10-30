/**
 * Response of GET /admin/analytics/orders/today.
 *
 * The range fields are returned so a client can show exactly which
 * window was counted, and so a mismatch between the browser's idea of
 * "today" and the business day is visible rather than silent.
 */
export interface TodayOrdersSummary {
  /** Always 'Asia/Dhaka' — the business timezone the count was taken in. */
  timezone: string;
  /** UTC instant at which the Dhaka business day began. */
  date: string;
  /** Inclusive start of the counted window, ISO-8601 UTC. */
  range_start: string;
  /** Exclusive end of the counted window, ISO-8601 UTC. */
  range_end: string;
  /** Orders created in the window, every status included. */
  total_orders: number;
  /** Sum of final_amount in the window, excluding CANCELLED orders. */
  total_revenue: number;
}
