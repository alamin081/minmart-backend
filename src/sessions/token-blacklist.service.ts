import { Injectable, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';

/**
 * In-memory token blacklist for instant access token revocation.
 * Keys are prefixed with `bl:` (blacklist) + JWT ID (jti).
 * TTL matches the remaining lifetime of the access token (max 15 min).
 *
 * Redis-swappable: Replace CacheModule.register() in SessionsModule
 * with CacheModule.register({ store: redisStore, ... }) — no code changes needed here.
 */
@Injectable()
export class TokenBlacklistService {
  constructor(
    @Inject(CACHE_MANAGER)
    private readonly cache: Cache,
  ) {}

  /**
   * Blacklist an access token's JTI so it's rejected on next request.
   * @param jti  - The JWT ID from the token payload
   * @param ttlSeconds - Remaining lifetime of the token (max 900s = 15 min)
   */
  async blacklistToken(jti: string, ttlSeconds: number): Promise<void> {
    // cache-manager v5+ uses milliseconds for TTL
    await this.cache.set(`bl:${jti}`, '1', ttlSeconds * 1000);
  }

  /**
   * Check if a token's JTI has been blacklisted.
   */
  async isBlacklisted(jti: string): Promise<boolean> {
    const val = await this.cache.get(`bl:${jti}`);
    return !!val;
  }
}
