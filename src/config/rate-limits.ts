import { ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { resolveClientIp } from '../common/http/client-ip';

/**
 * ============================================================
 * AUTH-2 — rate limits that survive carrier-grade NAT (S7, R4)
 * ============================================================
 *
 * Bangladeshi mobile operators put thousands of subscribers behind one
 * public IPv4 address. A limit keyed only on the IP lets a few people
 * lock out everybody else on that address (seen in the AUTH-1 live run:
 * ten logins a minute from one machine already answered 429). So:
 *
 *  - the main key is the thing being protected or the one acting:
 *    the user (signed-in traffic), the session (refresh), the phone or
 *    e-mail (signup, forgot/reset password);
 *  - the IP limit stays, but high: it only stops one address from
 *    hammering many accounts, not a crowd of real users;
 *  - login keeps B7: per-phone progressive delay on failures (never a
 *    lock), one attempt at a time per (phone, IP), plus a per-IP cap on
 *    FAILED logins, so successful logins behind a shared IP never use it up.
 *
 * Every limit below can be changed with the env key next to it (a
 * positive integer, read on each request). Windows are fixed in code.
 * Keys never hold a raw phone, e-mail, token or IP (the throttler hashes
 * its keys; the account guard and login counters use HMAC).
 *
 * The global ThrottlerGuard counts per route (its key includes the
 * controller and handler), as it did before AUTH-2.
 */
export const MINUTE_MS = 60_000;

export interface LimitSpec {
  /** env key that overrides the default */
  env: string;
  default: number;
  ttlMs: number;
}

export const RATE_LIMITS = {
  /** Signed-in traffic, per user, per route. */
  user: { env: 'THROTTLE_USER_LIMIT', default: 300, ttlMs: MINUTE_MS },
  /** Anonymous traffic, per IP, per route (catalog browsing behind CGNAT). */
  ip: { env: 'THROTTLE_IP_LIMIT', default: 600, ttlMs: MINUTE_MS },
  /** POST /auth/login, all attempts, per IP: protects bcrypt CPU. */
  loginIp: { env: 'RATE_LOGIN_IP_LIMIT', default: 300, ttlMs: MINUTE_MS },
  /** Failed logins per IP (LoginAttemptsService); successes never count. */
  loginIpFailures: { env: 'LOGIN_IP_FAILURE_LIMIT', default: 100, ttlMs: 15 * MINUTE_MS },
  /** POST /auth/signup per IP. */
  signupIp: { env: 'RATE_SIGNUP_IP_LIMIT', default: 50, ttlMs: 15 * MINUTE_MS },
  /** POST /auth/signup per phone number. */
  signupPhone: { env: 'RATE_SIGNUP_PHONE_LIMIT', default: 5, ttlMs: 60 * MINUTE_MS },
  /** POST /auth/refresh per IP (the per-session limit is REFRESH_SESSION_LIMIT). */
  refreshIp: { env: 'RATE_REFRESH_IP_LIMIT', default: 300, ttlMs: MINUTE_MS },
  /** POST /auth/forgot-password and /auth/reset-password per IP. */
  resetIp: { env: 'RATE_RESET_IP_LIMIT', default: 30, ttlMs: 15 * MINUTE_MS },
  /** POST /auth/forgot-password per e-mail address (each one sends a mail). */
  forgotEmail: { env: 'RATE_FORGOT_EMAIL_LIMIT', default: 3, ttlMs: 60 * MINUTE_MS },
  /** POST /auth/forgot-password per phone number (AUTH-3: phone-only accounts ask too). */
  forgotPhone: { env: 'RATE_FORGOT_PHONE_LIMIT', default: 3, ttlMs: 60 * MINUTE_MS },
  /** POST /auth/reset-password per e-mail address (wrong tokens for one account). */
  resetEmail: { env: 'RATE_RESET_EMAIL_LIMIT', default: 5, ttlMs: 15 * MINUTE_MS },
  /** POST /auth/change-password per user. */
  changePassword: { env: 'RATE_CHANGE_PASSWORD_LIMIT', default: 5, ttlMs: 15 * MINUTE_MS },
  /** DELETE /users/me per user (AUTH-3): password guesses on a stolen session. */
  deleteAccount: { env: 'RATE_DELETE_ACCOUNT_LIMIT', default: 5, ttlMs: 60 * MINUTE_MS },
  /** POST /admin/users/:id/reset-password per acting admin. */
  adminReset: { env: 'RATE_ADMIN_RESET_LIMIT', default: 10, ttlMs: 15 * MINUTE_MS },
} as const satisfies Record<string, LimitSpec>;

/** Env keys validated at startup (positive integers when set). */
export const RATE_LIMIT_ENV_KEYS: readonly string[] = Object.values(RATE_LIMITS).map((l) => l.env);

/** The limit in force: the env override when it is a positive integer, else the default. */
export function limitOf(spec: LimitSpec, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[spec.env];
  return typeof raw === 'string' && /^[1-9]\d*$/.test(raw.trim()) ? Number(raw.trim()) : spec.default;
}

/** Throttler override for one route: `@Throttle({ default: throttle(RATE_LIMITS.x, ipTracker) })`. */
export function throttle(spec: LimitSpec, getTracker: (req: Record<string, any>) => string) {
  return { limit: () => limitOf(spec), ttl: spec.ttlMs, getTracker };
}

/** The signed-in user's id from JwtAuthGuard (which runs before ThrottlerGuard), if any. */
function userId(req: Record<string, any>): string | undefined {
  const sub = req?.user?.sub;
  return sub !== undefined && sub !== null && String(sub) !== '' ? String(sub) : undefined;
}

export function ipTracker(req: Record<string, any>): string {
  return `ip:${resolveClientIp(req as Request)}`;
}

/** The signed-in user, else the client IP (an invalid token on a public route is anonymous). */
export function userOrIpTracker(req: Record<string, any>): string {
  const id = userId(req);
  return id ? `user:${id}` : ipTracker(req);
}

/** Global limit: per user when signed in, per IP otherwise. */
export function globalLimit(context: ExecutionContext): number {
  const req = context.switchToHttp().getRequest<Record<string, any>>();
  return limitOf(userId(req) ? RATE_LIMITS.user : RATE_LIMITS.ip);
}
