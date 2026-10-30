/**
 * ============================================================
 * Session model — enums and lifetimes
 * ============================================================
 *
 * See code-base-audit/Docs/Production-Readiness/Authentication/
 *   04-DATABASE-SESSION-DESIGN.md §2 (schema), §4 (lifetimes)
 *   03-RECOMMENDED-AUTH-ARCHITECTURE.md §3–§5 (rotation, grace)
 */

/**
 * Why a session was revoked. Mirrors the Postgres enum type
 * `session_revocation_reason` created by HardenUserSessions1725300000000 —
 * an enum rather than a free varchar, so a typo cannot silently invent
 * a new category.
 */
export enum SessionRevocationReason {
  USER_LOGOUT = 'USER_LOGOUT',
  USER_LOGOUT_ALL = 'USER_LOGOUT_ALL',
  PASSWORD_CHANGED = 'PASSWORD_CHANGED',
  PASSWORD_RESET = 'PASSWORD_RESET',
  ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED',
  ROLE_CHANGED = 'ROLE_CHANGED',
  ADMIN_REVOKED = 'ADMIN_REVOKED',
  SESSION_LIMIT = 'SESSION_LIMIT',
  REUSE_DETECTED = 'REUSE_DETECTED',
  EXPIRED = 'EXPIRED',
}

/**
 * Client platform. Mirrors the Postgres enum type `session_device_type`.
 *
 * Server-derived only — never read from a client-supplied body field.
 * There is no mobile client yet, so every session is WEB today; the
 * other values exist so the schema does not have to change when one
 * ships.
 */
export enum SessionDeviceType {
  WEB = 'web',
  ANDROID = 'android',
  IOS = 'ios',
}

/**
 * How `refresh_token_hash` was produced.
 *
 * A varchar + CHECK constraint, not a Postgres enum: the column is
 * transitional and is dropped once no bcrypt rows remain, and a plain
 * column drops without a separate DROP TYPE.
 *
 *   bcrypt — sessions created before B1. bcrypt reads only the first
 *            72 bytes of its input, which for these JWTs is the header
 *            and the start of the payload, so any refresh token of the
 *            same user matches. Accepted for one refresh only: the
 *            first successful refresh upgrades the row to sha256.
 *   sha256 — SHA-256 of the complete token string. Deterministic, so it
 *            can sit in a compare-and-set WHERE clause.
 */
export enum TokenHashAlg {
  BCRYPT = 'bcrypt',
  SHA256 = 'sha256',
}

/**
 * Idle and absolute lifetimes, in days, per platform.
 *
 * `expires_at` (idle) slides forward on every rotation; it is clamped
 * to `absolute_expires_at`, which is written once at login and never
 * moves. Without the absolute ceiling a session refreshed once a day
 * would never expire.
 */
export const SESSION_LIFETIMES: Readonly<
  Record<SessionDeviceType, { readonly idleDays: number; readonly absoluteDays: number }>
> = {
  [SessionDeviceType.WEB]: { idleDays: 7, absoluteDays: 30 },
  [SessionDeviceType.ANDROID]: { idleDays: 30, absoluteDays: 90 },
  [SessionDeviceType.IOS]: { idleDays: 30, absoluteDays: 90 },
};

/**
 * Seconds after a rotation during which the token it replaced is
 * treated as a benign retry (a slow network, a second tab) rather than
 * as theft. Option (C): inside the window nothing is issued and nothing
 * rotates — the caller is told to keep the tokens it already has.
 */
export const REFRESH_GRACE_SECONDS = 15;

/** Result of presenting a refresh token to SessionsService.rotateSession. */
export enum RotationOutcome {
  /** This request won the compare-and-set and owns the new token. */
  ROTATED = 'ROTATED',
  /** The token was rotated by another request within the grace window. */
  GRACE = 'GRACE',
  /** An already-replaced token, outside the window. The family is revoked. */
  REUSE_DETECTED = 'REUSE_DETECTED',
  /** Unknown, revoked, expired, or simply wrong. No family action. */
  INVALID = 'INVALID',
}
