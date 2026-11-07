import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { createHmac, randomBytes } from 'crypto';
import { LimitSpec, limitOf } from '../config/rate-limits';

/**
 * ============================================================
 * AUTH-2 — per-account rate limits (signup, forgot/reset password)
 * ============================================================
 *
 * The global ThrottlerGuard limits these routes per IP, and AUTH-2 set
 * those IP limits high because of carrier NAT. This guard adds the
 * account-side limit: per phone number or e-mail address, taken from
 * the request body.
 *
 * Guards run before the ValidationPipe, so the body is raw here: the
 * value is normalised the same way for every spelling (phone: its last
 * ten digits, so 01712…, 8801712… and +8801712… share one counter;
 * e-mail: trimmed and lower-cased). A missing or non-string value is not
 * counted — validation rejects that request right after.
 *
 * The counter key is an HMAC of the value (keyed from JWT_SECRET), so no
 * phone or e-mail reaches Redis. Over the limit: 429 with
 * Retry-After; the exception filter adds `code: RATE_LIMITED`.
 *
 * Lockout abuse: anyone can use up another person's allowance here,
 * because the key is the victim's own phone or e-mail. The windows are
 * short and nothing is locked beyond them, and none of these routes is
 * login — signing in is never blocked by these counters.
 */
export type AccountKind = 'phone' | 'email';

export interface AccountRateLimitOptions {
  /** counter namespace, e.g. 'signup-phone' */
  name: string;
  /** body field that names the account */
  field: string;
  kind: AccountKind;
  spec: LimitSpec;
}

export const ACCOUNT_RATE_LIMIT = 'auth2:account-rate-limit';

/**
 * Use together with `@UseGuards(AccountRateLimitGuard)`. Several limits
 * may be given (AUTH-3: forgot-password counts per e-mail and per phone);
 * each one counts only when its field is in the body.
 */
export const AccountRateLimit = (...options: AccountRateLimitOptions[]) => SetMetadata(ACCOUNT_RATE_LIMIT, options);

export function normalizeAccountValue(kind: AccountKind, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim();
  if (v === '') return undefined;
  if (kind === 'email') return v.toLowerCase();
  const digits = v.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits || undefined;
}

@Injectable()
export class AccountRateLimitGuard implements CanActivate {
  private readonly hmacKey: Buffer;

  constructor(
    private readonly reflector: Reflector,
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    config: ConfigService,
  ) {
    const secret = config.get<string>('JWT_SECRET');
    // Without JWT_SECRET (unit tests only — the app refuses to start
    // without it) a per-process key still hashes; it just is not shared.
    this.hmacKey = createHmac('sha256', secret || randomBytes(32)).update('mm:account-rate-limit:v1').digest();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const all = this.reflector.get<AccountRateLimitOptions[] | undefined>(ACCOUNT_RATE_LIMIT, context.getHandler());
    for (const options of all ?? []) await this.check(context, options);
    return true;
  }

  private async check(context: ExecutionContext, options: AccountRateLimitOptions): Promise<void> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const value = normalizeAccountValue(options.kind, (req.body as Record<string, unknown> | undefined)?.[options.field]);
    if (!value) return;

    const limit = limitOf(options.spec);
    const ttlMs = options.spec.ttlMs;
    const key = `acct:${options.name}:${createHmac('sha256', this.hmacKey).update(value).digest('hex')}`;
    const record = await this.storage.increment(key, ttlMs, limit, ttlMs, options.name);

    if (record.isBlocked || record.totalHits > limit) {
      const wait = Math.max(1, Math.ceil(record.isBlocked ? record.timeToBlockExpire : record.timeToExpire));
      http.getResponse<Response>().setHeader('Retry-After', String(wait));
      throw new HttpException('ACCOUNT_RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
