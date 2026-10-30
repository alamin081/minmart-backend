import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { readRefreshCookie } from './auth-cookies';

export const REFRESH_RATE_LIMITED = 'REFRESH_RATE_LIMITED';
export const DEFAULT_REFRESH_SESSION_LIMIT = 10;
export const DEFAULT_REFRESH_SESSION_TTL_SECONDS = 60;

const positiveInt = (raw: unknown, fallback: number): number => {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * ============================================================
 * B6 — per-session refresh throttle
 * ============================================================
 *
 * A second limit on POST /auth/refresh, keyed by the session (sid),
 * alongside the per-IP limit of the global ThrottlerGuard. Default
 * 10 per 60 s (REFRESH_SESSION_LIMIT / REFRESH_SESSION_TTL_SECONDS):
 * a healthy session refreshes about once per 10-minute access token,
 * plus a few tabs.
 *
 * The key comes ONLY from a refresh token whose signature verified. A
 * token that does not verify gets no per-session counting at all —
 * otherwise anyone could put a victim's sid into a forged token and use
 * up the victim's allowance. Such requests are still bounded by the IP
 * limit, and the refresh itself rejects them.
 *
 * Over the limit: 429 REFRESH_RATE_LIMITED with Retry-After (seconds).
 * Storage is the fail-open throttler storage (Redis, else memory).
 */
@Injectable()
export class RefreshSessionThrottleGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const sid = await this.verifiedSid(req);
    if (!sid) return true;

    const limit = positiveInt(this.config.get('REFRESH_SESSION_LIMIT'), DEFAULT_REFRESH_SESSION_LIMIT);
    const ttlMs = positiveInt(this.config.get('REFRESH_SESSION_TTL_SECONDS'), DEFAULT_REFRESH_SESSION_TTL_SECONDS) * 1000;
    const record = await this.storage.increment(`refresh-sid:${sid}`, ttlMs, limit, ttlMs, 'refresh-session');

    if (record.isBlocked || record.totalHits > limit) {
      const wait = Math.max(1, Math.ceil(record.isBlocked ? record.timeToBlockExpire : record.timeToExpire));
      http.getResponse<Response>().setHeader('Retry-After', String(wait));
      throw new HttpException(REFRESH_RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  /** sid of the first presented refresh token (body, then cookie) whose signature verifies. */
  private async verifiedSid(req: Request): Promise<string | undefined> {
    const body: unknown = (req.body as Record<string, unknown> | undefined)?.refresh_token;
    const candidates = [typeof body === 'string' && body !== '' ? body : undefined, readRefreshCookie(req)];
    const secret = this.config.get<string>('JWT_REFRESH_SECRET');
    for (const token of candidates) {
      if (!token) continue;
      try {
        const payload = await this.jwt.verifyAsync<JwtPayload>(token, { secret });
        if (typeof payload.sid === 'string' && payload.sid !== '') return payload.sid;
      } catch {
        // not verifiable → no per-session key from this token
      }
    }
    return undefined;
  }
}
