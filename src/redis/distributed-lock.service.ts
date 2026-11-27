import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { sanitizeCacheSegment } from './cache-keys';
import { REDIS_CLIENT } from './redis.constants';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const EXTEND_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

export interface LockHandle {
  key: string;
  token: string;
}

export interface LockAcquireResult {
  acquired: boolean;
  unavailable: boolean;
  handle: LockHandle | null;
}

export interface WithLockResult<T> {
  executed: boolean;
  skipped: boolean;
  fallback: boolean;
  value?: T;
}

/**
 * Redis A (`noeviction`, AOF) Distributed Lock Service for cron jobs and
 * cross-instance coordination.
 *
 * Guarantees:
 * - Atomic acquisition via `SET key ownerToken NX PX ttlMs`.
 * - Safe owner-verified release & lease renewal via Lua scripts, so a slow
 *   replica whose lease expired can NEVER unlock another replica's lock.
 * - Fail-open single-instance fallback when Redis A is disabled or unreachable
 *   (configurable via `fallbackWhenUnavailable`).
 */
@Injectable()
export class DistributedLockService {
  private readonly logger = new Logger(DistributedLockService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  private buildKey(lockName: string): string {
    return `lock:${sanitizeCacheSegment(lockName, 120)}`;
  }

  /** Try once to acquire a distributed lock with a bounded lease TTL (ms). */
  async acquire(lockName: string, ttlMs: number): Promise<LockAcquireResult> {
    if (!this.client) {
      return { acquired: false, unavailable: true, handle: null };
    }
    const key = this.buildKey(lockName);
    const token = randomUUID();
    const boundedTtlMs = Math.max(1_000, Math.floor(ttlMs));
    try {
      const ok = await this.client.set(key, token, 'PX', boundedTtlMs, 'NX');
      if (ok === 'OK') {
        return { acquired: true, unavailable: false, handle: { key, token } };
      }
      return { acquired: false, unavailable: false, handle: null };
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`Distributed lock acquire failed for "${lockName}" (${e.name}: ${e.message})`);
      return { acquired: false, unavailable: true, handle: null };
    }
  }

  /** Safely release a lock only if the caller still owns the token. */
  async release(handle: LockHandle | null): Promise<boolean> {
    if (!handle || !this.client) return false;
    try {
      const result = await this.client.eval(RELEASE_LOCK_LUA, 1, handle.key, handle.token);
      return Number(result) === 1;
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`Distributed lock release failed (${e.name}: ${e.message})`);
      return false;
    }
  }

  /** Extend an existing lock's lease only if the caller still owns the token. */
  async extend(handle: LockHandle | null, ttlMs: number): Promise<boolean> {
    if (!handle || !this.client) return false;
    const boundedTtlMs = Math.max(1_000, Math.floor(ttlMs));
    try {
      const result = await this.client.eval(
        EXTEND_LOCK_LUA,
        1,
        handle.key,
        handle.token,
        String(boundedTtlMs),
      );
      return Number(result) === 1;
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`Distributed lock extend failed (${e.name}: ${e.message})`);
      return false;
    }
  }

  /**
   * Execute `fn` exclusively across all backend replicas under a distributed lock.
   * Always releases the lock in `finally`.
   */
  async withLock<T>(
    lockName: string,
    ttlMs: number,
    fn: (handle: LockHandle | null) => Promise<T>,
    options: { fallbackWhenUnavailable?: boolean } = {},
  ): Promise<WithLockResult<T>> {
    const fallbackWhenUnavailable = options.fallbackWhenUnavailable ?? true;
    const attempt = await this.acquire(lockName, ttlMs);

    if (attempt.unavailable) {
      if (!fallbackWhenUnavailable) {
        this.logger.warn(`Skipping "${lockName}" — Redis lock unavailable and fallback disabled`);
        return { executed: false, skipped: true, fallback: false };
      }
      const value = await fn(null);
      return { executed: true, skipped: false, fallback: true, value };
    }

    if (!attempt.acquired || !attempt.handle) {
      this.logger.debug(`Skipping "${lockName}" — lock held by another instance`);
      return { executed: false, skipped: true, fallback: false };
    }

    try {
      const value = await fn(attempt.handle);
      return { executed: true, skipped: false, fallback: false, value };
    } finally {
      await this.release(attempt.handle);
    }
  }
}
