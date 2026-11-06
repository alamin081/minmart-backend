import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  CSRF_TOKEN_INVALID,
  cookieSettings,
  readRefreshCookie,
  safeEqual,
} from '../../authentication/auth-cookies';
import { ErrorCode, coded } from '../errors/error-codes';

/**
 * Marks a handler that accepts the mm_rt cookie as its credential.
 * Only such handlers are CSRF-checked (B3, decision 3): requests
 * authenticated by a Bearer header, or by nothing at all, carry no
 * ambient credential a cross-site page could borrow.
 */
export const COOKIE_CREDENTIAL_KEY = 'cookieCredential';
export const CookieCredential = () => SetMetadata(COOKIE_CREDENTIAL_KEY, true);

/**
 * SSLCommerz posts these server-to-server with no cookie and no CSRF
 * token; they must never be CSRF-checked or every payment breaks
 * (05 §4). Matched exactly — `/payments/successX` is not exempt.
 * They are protected instead by gateway `val_id` validation (S0.2).
 */
export const CSRF_EXEMPT_PATHS: readonly string[] = Object.freeze([
  '/api/v1/payments/success',
  '/api/v1/payments/fail',
  '/api/v1/payments/cancel',
  '/api/v1/payments/ipn',
]);

export function isCsrfExempt(url: string): boolean {
  return CSRF_EXEMPT_PATHS.includes(url.split('?')[0]);
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Double-submit CSRF check (05 §4): the X-CSRF-Token header must equal
 * the mm_csrf cookie, compared in constant time.
 *
 * Applies only when ALL hold: the cookie transport is on; the method
 * changes state; the path is not a payment callback; the handler is
 * @CookieCredential(); the request carries mm_rt; and it does NOT also
 * present the refresh token in the body (a caller that knows the token
 * is not riding an ambient credential — the controller still rejects a
 * body token that differs from the cookie).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (!cookieSettings().enabled) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!STATE_CHANGING.has(req.method)) return true;
    if (isCsrfExempt(req.originalUrl ?? req.url)) return true;

    const marked = this.reflector.getAllAndOverride<boolean>(COOKIE_CREDENTIAL_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!marked) return true;
    if (!readRefreshCookie(req)) return true;

    const bodyToken: unknown = (req.body as Record<string, unknown> | undefined)?.refresh_token;
    if (typeof bodyToken === 'string' && bodyToken !== '') return true;

    if (!safeEqual(req.headers[CSRF_HEADER], req.cookies?.[CSRF_COOKIE])) {
      throw new ForbiddenException(coded(CSRF_TOKEN_INVALID, ErrorCode.CSRF_TOKEN_INVALID));
    }
    return true;
  }
}
