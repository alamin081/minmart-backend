/**
 * ============================================================
 * Stable, machine-readable error codes (AUTH-1, audit E14)
 * ============================================================
 *
 * Carried in the optional `code` field of the error envelope
 * (GlobalExceptionFilter). Clients — the mobile app above all — branch on
 * `code`, never on `message`. `message` keeps its existing text so the
 * web client is unaffected.
 *
 * Rules: a code is never renamed or reused for another meaning (installed
 * apps live for months). New codes may be added. The meaning of each code
 * and what a client should do is in docs/mobile/MOBILE_AUTH_CONTRACT.md.
 */

export enum ErrorCode {
  // Access token (Authorization: Bearer) on a protected route
  TOKEN_MISSING = 'TOKEN_MISSING',
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
  TOKEN_INVALID = 'TOKEN_INVALID',

  // Session behind a token
  SESSION_REVOKED = 'SESSION_REVOKED',
  SESSION_EXPIRED = 'SESSION_EXPIRED',

  // Refresh transport
  NO_REFRESH_TOKEN = 'NO_REFRESH_TOKEN',
  BODY_TRANSPORT_RETIRED = 'BODY_TRANSPORT_RETIRED',
  AMBIGUOUS_TOKEN_TRANSPORT = 'AMBIGUOUS_TOKEN_TRANSPORT',
  CSRF_TOKEN_INVALID = 'CSRF_TOKEN_INVALID',

  // Account
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  ACCOUNT_INACTIVE = 'ACCOUNT_INACTIVE',
  ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED',
  PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED',
  MOBILE_CUSTOMER_ONLY = 'MOBILE_CUSTOMER_ONLY',

  // Account deletion (AUTH-3, DELETE /users/me)
  ACCOUNT_HAS_ACTIVE_ORDERS = 'ACCOUNT_HAS_ACTIVE_ORDERS',
  STAFF_ACCOUNT_NOT_DELETABLE = 'STAFF_ACCOUNT_NOT_DELETABLE',

  // Generic, set by GlobalExceptionFilter when the thrower set none
  RATE_LIMITED = 'RATE_LIMITED',
  VALIDATION_FAILED = 'VALIDATION_FAILED',
}

/** Exception body with the unchanged human message plus a stable code. */
export function coded(message: string, code: ErrorCode): { message: string; code: ErrorCode } {
  return { message, code };
}
