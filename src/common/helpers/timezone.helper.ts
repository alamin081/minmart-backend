/**
 * ============================================================
 * Timezone Helper — Asia/Dhaka business days
 * ============================================================
 *
 * MinMart's business day is the Asia/Dhaka calendar day, but
 * `orders.created_at` is `timestamp without time zone` holding UTC
 * (the column defaults to `now()`). Comparing it against a bare date
 * therefore answers a question about the UTC day, not the Dhaka one:
 * an order placed at 03:00 in Dhaka is stored at 21:00 on the previous
 * UTC date, and a naive filter drops it from "today".
 *
 * Every helper here converts a Dhaka calendar date into a half-open
 * UTC instant range [from, to). Comparing `created_at >= :from AND
 * created_at < :to` keeps the predicate sargable, so the index on
 * orders.created_at is still usable — unlike wrapping the column in
 * `AT TIME ZONE`, which would force a sequential scan.
 *
 * Asia/Dhaka is UTC+06:00 year round and observes no daylight saving,
 * so a fixed offset is exact. (Bangladesh trialled DST in 2009 only.)
 * All arithmetic is done in UTC so the result never depends on the
 * server's own timezone.
 */

/** IANA zone name, for SQL that needs it by name. */
export const DHAKA_TIMEZONE = 'Asia/Dhaka';

/** Asia/Dhaka is UTC+06:00, no DST. */
export const DHAKA_UTC_OFFSET_MINUTES = 6 * 60;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/** A half-open UTC range: from inclusive, to exclusive. */
export interface UtcDayRange {
  from: Date;
  to: Date;
}

/** Calendar dates only — 'YYYY-MM-DD'. */
export const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The Dhaka wall-clock reading of a UTC instant, expressed as a Date
 * whose UTC fields hold the Dhaka date and time.
 */
function dhakaWallClock(instant: Date): Date {
  return new Date(instant.getTime() + DHAKA_UTC_OFFSET_MINUTES * MS_PER_MINUTE);
}

/**
 * Parse 'YYYY-MM-DD' into its UTC year/month/day parts.
 * Returns null when the string is not a real calendar date.
 */
function parseCalendarDate(date: string): { y: number; m: number; d: number } | null {
  if (!CALENDAR_DATE_PATTERN.test(date)) {
    return null;
  }

  const [y, m, d] = date.split('-').map(Number);

  // Reject impossible dates such as 2026-02-31, which Date.UTC would
  // silently roll forward into March.
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    return null;
  }

  return { y, m: m - 1, d };
}

/**
 * The UTC instant at which a Dhaka calendar date begins (00:00 Dhaka).
 * Null for a malformed or impossible date.
 */
export function dhakaDateStartUtc(date: string): Date | null {
  const parts = parseCalendarDate(date);
  if (!parts) {
    return null;
  }

  return new Date(
    Date.UTC(parts.y, parts.m, parts.d) - DHAKA_UTC_OFFSET_MINUTES * MS_PER_MINUTE,
  );
}

/**
 * The UTC instant at which a Dhaka calendar date ends, exclusive —
 * i.e. 00:00 Dhaka on the following day. Null for an invalid date.
 */
export function dhakaDateEndUtcExclusive(date: string): Date | null {
  const start = dhakaDateStartUtc(date);
  return start ? new Date(start.getTime() + MS_PER_DAY) : null;
}

/**
 * The UTC range covering the Dhaka calendar day that `now` falls in.
 * `now` is injectable so the behaviour is testable at a fixed instant.
 */
export function dhakaTodayRangeUtc(now: Date = new Date()): UtcDayRange {
  const wall = dhakaWallClock(now);
  const startMs =
    Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()) -
    DHAKA_UTC_OFFSET_MINUTES * MS_PER_MINUTE;

  return { from: new Date(startMs), to: new Date(startMs + MS_PER_DAY) };
}

/** The Dhaka calendar date of a UTC instant, as 'YYYY-MM-DD'. */
export function dhakaDateString(instant: Date = new Date()): string {
  return dhakaWallClock(instant).toISOString().slice(0, 10);
}
