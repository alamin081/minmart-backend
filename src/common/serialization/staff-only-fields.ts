/**
 * ============================================================
 * Staff-only response fields (T0, audit E5 / ACR-008)
 * ============================================================
 *
 * The single list of fields that never reach a caller who is not staff
 * (anonymous, customer, delivery agent). CustomerViewInterceptor applies
 * it to every HTTP response, so no service strips fields by hand and a
 * new route cannot forget it. Staff (STAFF_ROLES) get responses unchanged.
 *
 * Structural projections (e.g. staff identities in order history, the
 * warehouse rows on inventory reads) live in the owning service; this
 * list is only for fields that are sensitive wherever they appear.
 */

import { StreamableFile } from '@nestjs/common';

export const STAFF_ONLY_FIELDS = ['cost_price'] as const;

const HIDDEN: ReadonlySet<string> = new Set(STAFF_ONLY_FIELDS);

/** Values that are serialised as a whole and must not be walked. */
function isOpaque(value: object): boolean {
  return (
    value instanceof Date ||
    value instanceof StreamableFile ||
    Buffer.isBuffer(value) ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    typeof (value as { pipe?: unknown }).pipe === 'function'
  );
}

/**
 * Returns a copy of `value` with every STAFF_ONLY_FIELDS key removed at any
 * depth. The input is never mutated: services may hand out cached objects
 * that a later staff request must still see whole.
 */
export function stripStaffOnlyFields<T>(value: T): T {
  return strip(value, new WeakMap()) as T;
}

function strip(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object' || isOpaque(value)) {
    return value;
  }
  if (seen.has(value)) return seen.get(value);

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const item of value) out.push(strip(item, seen));
    return out;
  }

  // Own enumerable keys only — the same keys JSON.stringify would emit.
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const [key, child] of Object.entries(value)) {
    if (HIDDEN.has(key)) continue;
    out[key] = strip(child, seen);
  }
  return out;
}
