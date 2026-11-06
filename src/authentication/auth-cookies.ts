/**
 * ============================================================
 * B3 — web cookie transport for the refresh token
 * ============================================================
 *
 * Design: 05-API-ENDPOINT-DESIGN.md §2–§4, 06-WEB-MOBILE-INTEGRATION.md §4.
 *
 *   mm_rt    the refresh token. HttpOnly, SameSite=Lax, host-only,
 *            Path=/api/v1/auth — it travels only to the auth routes.
 *   mm_csrf  a random double-submit token. Readable by JS (Path=/), echoed
 *            back in X-CSRF-Token when the cookie is the credential.
 *
 * Everything is behind AUTH_COOKIE_TRANSPORT. Off (the default) means
 * no cookie is set, read or cleared — the API behaves exactly as before.
 *
 * Until the frontend moves to cookies (B6) the web client still sends
 * the refresh token in the body, so while the flag is on both transports
 * are accepted and login/refresh answer in both. LEGACY_COOKIE_CUTOVER_AT
 * ends that: once it has passed, a body token is refused and the body
 * no longer carries refresh_token. It is a date, not a boolean, so the
 * window cannot be left open by neglect (06 §4.5).
 *
 * Settings are read from process.env per request. ConfigModule loads
 * .env into process.env, and in Docker the variables are set directly.
 */

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { CookieOptions, Request, Response } from 'express';
import { randomBytes, timingSafeEqual } from 'crypto';
import { ErrorCode, coded } from '../common/errors/error-codes';

export const REFRESH_COOKIE = 'mm_rt';
export const CSRF_COOKIE = 'mm_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/** Error codes returned by the refresh endpoint while the flag is on. */
export const AMBIGUOUS_TOKEN_TRANSPORT = 'AMBIGUOUS_TOKEN_TRANSPORT';
export const NO_REFRESH_TOKEN = 'NO_REFRESH_TOKEN';
export const BODY_TRANSPORT_RETIRED = 'BODY_TRANSPORT_RETIRED';
export const CSRF_TOKEN_INVALID = 'CSRF_TOKEN_INVALID';

/** Longest transitional window a cutover date may describe (06 §4). */
export const MAX_CUTOVER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type Env = Record<string, string | undefined>;

export interface CookieSettings {
  /** AUTH_COOKIE_TRANSPORT=true */
  enabled: boolean;
  /** Always true in production; COOKIE_SECURE=false is honoured only outside it. */
  secure: boolean;
  /** LEGACY_COOKIE_CUTOVER_AT has passed: body transport is closed. */
  cutoverPassed: boolean;
}

export function cookieSettings(env: Env = process.env, now: number = Date.now()): CookieSettings {
  const production = env.NODE_ENV === 'production';
  const cutover = env.LEGACY_COOKIE_CUTOVER_AT?.trim();
  return {
    enabled: env.AUTH_COOKIE_TRANSPORT === 'true',
    secure: production ? true : env.COOKIE_SECURE !== 'false',
    cutoverPassed: !!cutover && Date.parse(cutover) <= now,
  };
}

/** True when the cookie path is on. Used by the refresh DTO's validation. */
export const cookieTransportEnabled = (): boolean => cookieSettings().enabled;

export function refreshCookieOptions(s: CookieSettings): CookieOptions {
  // No `domain`: host-only, so a sibling subdomain never receives it.
  return { httpOnly: true, secure: s.secure, sameSite: 'lax', path: REFRESH_COOKIE_PATH };
}

export function csrfCookieOptions(s: CookieSettings): CookieOptions {
  return { httpOnly: false, secure: s.secure, sameSite: 'lax', path: '/' };
}

/** Seconds-precision lifetime of a JWT we just issued, from its own `exp`. */
function remainingMs(jwt: string, now: number): number {
  try {
    const { exp } = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as { exp?: number };
    return typeof exp === 'number' ? Math.max(exp * 1000 - now, 0) : 0;
  } catch {
    return 0;
  }
}

/** Set mm_rt (the refresh token) and a fresh mm_csrf, both expiring with the token. */
export function issueAuthCookies(res: Response, refreshToken: string, s: CookieSettings, now: number = Date.now()): void {
  const maxAge = remainingMs(refreshToken, now);
  res.cookie(REFRESH_COOKIE, refreshToken, { ...refreshCookieOptions(s), maxAge });
  res.cookie(CSRF_COOKIE, randomBytes(32).toString('base64url'), { ...csrfCookieOptions(s), maxAge });
}

/** Expire both cookies (same name, path and flags they were set with). */
export function clearAuthCookies(res: Response, s: CookieSettings): void {
  res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(s));
  res.clearCookie(CSRF_COOKIE, csrfCookieOptions(s));
}

/** Constant-time string equality; false for anything that is not two non-empty strings. */
export function safeEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';

export function readRefreshCookie(req: Request): string | undefined {
  const v: unknown = req.cookies?.[REFRESH_COOKIE];
  return nonEmpty(v) ? v : undefined;
}

export type RefreshTransport = { kind: 'cookie' | 'body'; token: string };

/**
 * Decide which refresh token this request presents (flag on only).
 *
 *   cookie + body, same token  → body. The caller proved it knows the
 *                                token, so no CSRF is needed. This is the
 *                                pre-B6 web client: the browser attaches
 *                                the cookie, the app still sends the body.
 *   cookie + body, different   → 400 AMBIGUOUS_TOKEN_TRANSPORT.
 *   body only                  → body, until the cutover; then 401.
 *   (After the cutover any body token is refused, with or without a cookie.)
 *   cookie only                → cookie (CsrfGuard has already checked it).
 *   neither                    → 401 NO_REFRESH_TOKEN.
 */
export function resolveRefreshTransport(req: Request, bodyToken: unknown, s: CookieSettings): RefreshTransport {
  const cookie = readRefreshCookie(req);
  const body = nonEmpty(bodyToken) ? bodyToken : undefined;

  if (cookie && body && !safeEqual(cookie, body)) {
    throw new BadRequestException(coded(AMBIGUOUS_TOKEN_TRANSPORT, ErrorCode.AMBIGUOUS_TOKEN_TRANSPORT));
  }
  if (body) {
    if (s.cutoverPassed) throw new UnauthorizedException(coded(BODY_TRANSPORT_RETIRED, ErrorCode.BODY_TRANSPORT_RETIRED));
    return { kind: 'body', token: body };
  }
  if (cookie) return { kind: 'cookie', token: cookie };
  throw new UnauthorizedException(coded(NO_REFRESH_TOKEN, ErrorCode.NO_REFRESH_TOKEN));
}
