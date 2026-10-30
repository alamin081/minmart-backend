/**
 * ============================================================
 * Token policy — B2
 * ============================================================
 *
 * One definition of what a token must look like, used by JwtAuthGuard,
 * the tracking WebSocket gateway and the refresh endpoint.
 *
 * Token model (03-RECOMMENDED-AUTH-ARCHITECTURE.md §7):
 *   access   { sub, phone, role, sid, jti: jti_a, typ: 'access',  ver }
 *   refresh  { sub,              sid, jti: jti_r, typ: 'refresh', ver }
 *
 * Each token has its own jti, so blacklisting the access token at
 * logout can never collide with the refresh token's identity. The
 * refresh token carries no phone number and no role: it is opaque to
 * anyone who reads it, and the role in a refreshed access token comes
 * from the database, not from an old token.
 *
 * Legacy tokens — issued before B2 — have no `typ`, and the oldest have
 * no `sid`. They are accepted until LEGACY_TOKEN_SUNSET_AT, then
 * refused (04-DATABASE-SESSION-DESIGN.md §6, the seven-day sunset).
 */

import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

export const TOKEN_TYPE_ACCESS = 'access' as const;
export const TOKEN_TYPE_REFRESH = 'refresh' as const;

/** Claim-set version; bump when the token shape changes again. */
export const TOKEN_VERSION = 1;

/** Response message once legacy formats are retired. */
export const TOKEN_FORMAT_RETIRED = 'TOKEN_FORMAT_RETIRED';

/** Access-token lifetime when JWT_ACCESS_EXPIRY is unset (decision: 10 minutes). */
export const DEFAULT_ACCESS_EXPIRY = '10m';

export type TokenVerdict = { ok: true } | { ok: false; reason: string };

/**
 * True once LEGACY_TOKEN_SUNSET_AT is in the past.
 *
 * Unset → false: legacy tokens keep working (the pre-B2 behaviour).
 * Unparseable → true: refuse rather than guess. Startup validation
 * (config/env.validation.ts) rejects an unparseable value, so this
 * only matters if that check is bypassed.
 */
export function legacySunsetPassed(raw: string | undefined | null, now: Date = new Date()): boolean {
  if (raw === undefined || raw === null || raw.trim() === '') return false;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return true;
  return now.getTime() >= at;
}

/** A token is "modern" when it carries both a session id and a type. */
function isModern(p: Pick<JwtPayload, 'sid' | 'typ'>): boolean {
  return typeof p.sid === 'string' && p.sid.length > 0 && p.typ !== undefined;
}

/** For JwtAuthGuard and the WebSocket handshake. */
export function checkAccessToken(p: Pick<JwtPayload, 'sid' | 'typ'>, sunsetPassed: boolean): TokenVerdict {
  if (p.typ !== undefined && p.typ !== TOKEN_TYPE_ACCESS) {
    return { ok: false, reason: 'Invalid token type' };
  }
  if (sunsetPassed && !isModern(p)) {
    return { ok: false, reason: TOKEN_FORMAT_RETIRED };
  }
  return { ok: true };
}

/** For POST /auth/refresh. */
export function checkRefreshToken(p: Pick<JwtPayload, 'sid' | 'typ'>, sunsetPassed: boolean): TokenVerdict {
  if (p.typ !== undefined && p.typ !== TOKEN_TYPE_REFRESH) {
    return { ok: false, reason: 'Invalid token type' };
  }
  if (sunsetPassed && !isModern(p)) {
    return { ok: false, reason: TOKEN_FORMAT_RETIRED };
  }
  return { ok: true };
}
