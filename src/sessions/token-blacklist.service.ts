import { Injectable, Inject, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { RedisService } from '../redis/redis.service';

/** Outcome of blacklisting a token. */
export interface BlacklistWriteResult {
  /**
   * True only when Redis acknowledged the write, i.e. every backend
   * instance will see it. False when Redis is disabled, down, timed out
   * or refused the write (e.g. OOM under noeviction): the token is then
   * blacklisted in THIS instance's memory only.
   */
  shared: boolean;
}

/**
 * Access-token blacklist, keyed by JWT ID (jti) — B1.5.
 *
 * Two stores, both always consulted:
 *
 *   memory — this process's CACHE_MANAGER (in-memory). Written on every
 *            blacklist call, so this instance rejects the token at once
 *            whatever Redis does. NOT shared between backend instances.
 *   Redis  — `mm:bl:<jti>`, shared by every instance and persisted
 *            (AOF). Fail-open: when it cannot answer, the check falls
 *            back to memory rather than refusing every request.
 *
 * The blacklist is NOT the cross-instance revocation guarantee — the
 * PostgreSQL session is. JwtAuthGuard checks the session of every
 * sid-bearing token on every request, so a logged-out session is
 * refused on any instance even when Redis is down and this instance
 * never saw the logout. Only legacy tokens without sid rely on the
 * blacklist alone (until the B2 sunset).
 *
 * Keys hold only the jti, a random UUID — never a token.
 */
@Injectable()
export class TokenBlacklistService {
  private readonly logger = new Logger(TokenBlacklistService.name);

  constructor(
    @Inject(CACHE_MANAGER)
    private readonly cache: Cache,
    private readonly redis: RedisService,
  ) {}

  /**
   * Blacklist an access token's JTI so it's rejected on next request.
   * @param jti  - The JWT ID from the token payload
   * @param ttlSeconds - Remaining lifetime of the token (max 900s = 15 min)
   */
  async blacklistToken(jti: string, ttlSeconds: number): Promise<BlacklistWriteResult> {
    const key = `bl:${jti}`;

    // This instance first, unconditionally. cache-manager uses milliseconds.
    await this.cache.set(key, '1', ttlSeconds * 1000);

    const shared = await this.redis.setWithTtl(key, '1', ttlSeconds);
    if (!shared && this.redis.enabled) {
      this.logger.warn(
        'Blacklist write did not reach Redis; token revoked in this instance only ' +
          '(the PostgreSQL session revocation is the cross-instance guarantee)',
      );
    }
    return { shared };
  }

  /**
   * Check if a token's JTI has been blacklisted — here, or (when Redis
   * answers) by any instance.
   */
  async isBlacklisted(jti: string): Promise<boolean> {
    const key = `bl:${jti}`;
    if (await this.cache.get(key)) return true;

    // null = Redis could not answer: fall back to the local result above.
    return (await this.redis.exists(key)) === true;
  }
}
