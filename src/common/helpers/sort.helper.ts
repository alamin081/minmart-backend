/**
 * ============================================================
 * Sort Helper — Single source of truth for safe ORDER BY
 * ============================================================
 *
 * TypeORM does NOT parameterise the column name passed to
 * `.orderBy()` — it is interpolated straight into the SQL. Any
 * request-supplied `sortBy` must therefore be resolved against a
 * per-entity whitelist before it reaches the query builder.
 *
 * Usage:
 *   const sortColumn = resolveSortColumn(ORDER_SORT_COLUMNS, sortBy, 'created_at');
 *   qb.orderBy(`order.${sortColumn}`, sortOrder);
 */

/**
 * Resolve a requested sort column against a whitelist.
 * Anything not on the list — including SQL fragments — falls back
 * to `fallback`, so raw input never reaches the query builder.
 */
export function resolveSortColumn<T extends string>(
  allowed: readonly T[],
  requested: string | undefined | null,
  fallback: T,
): T {
  if (typeof requested === 'string' && (allowed as readonly string[]).includes(requested)) {
    return requested as T;
  }
  return fallback;
}

/** Sortable columns on the `orders` table. */
export const ORDER_SORT_COLUMNS = [
  'created_at',
  'updated_at',
  'order_number',
  'status',
  'final_amount',
  'total_amount',
] as const;

/** Sortable columns on the `users` table. */
export const USER_SORT_COLUMNS = [
  'created_at',
  'updated_at',
  'full_name',
  'email',
  'phone',
  'role',
] as const;

/** Sortable columns on the `sessions` table. */
export const SESSION_SORT_COLUMNS = [
  'created_at',
  'last_active_at',
  'expires_at',
] as const;
