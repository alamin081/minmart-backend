import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CACHE_CLIENT, REDIS_CACHE_TIMEOUT_MS, REDIS_KEY_PREFIX } from './redis.constants';

/** Repeated cache failure warnings are logged at most once per this window. */
const FAILURE_LOG_INTERVAL_MS = 30_000;

/** Default ±10% TTL jitter to prevent synchronized cache expirations (stampede). */
const DEFAULT_JITTER_RATIO = 0.1;

/** Max SCAN iterations per deleteByPrefix call to guarantee bounded latency. */
const MAX_SCAN_ITERATIONS = 500;

export interface CacheGetOrSetOptions<T> {
  /** Random TTL jitter ratio (0 to 0.5). Default 0.1 (±10%). */
  jitterRatio?: number;
  /** Skip reading and writing the cache (e.g., for staff/admin callers). */
  bypass?: boolean;
  /** Optional predicate to avoid caching empty/error values. */
  shouldCache?: (value: T) => boolean;
}

export interface CacheMetricsSnapshot {
  enabled: boolean;
  ready: boolean;
  hits: number;
  misses: number;
  hitRate: number;
  sets: number;
  invalidations: number;
  bypasses: number;
  errors: number;
  inFlightCount: number;
}

/**
 * Reusable, fail-open Application Cache Service backed by Redis B (`minmart-redis-cache`).
 *
 * Features:
 * - JSON serialization/deserialization
 * - TTL random jitter (prevents simultaneous expiry stampedes)
 * - In-process single-flight coalescing (`getOrSet`) so concurrent misses for the
 *   same key trigger only one PostgreSQL query
 * - Safe cursor-based SCAN + UNLINK prefix invalidation (never calls blocking `KEYS`)
 * - Graceful degradation: any Redis error or outage transparently falls back to PostgreSQL
 * - Built-in hit/miss/error/bypass metrics
 *
 * Keys are passed WITHOUT the `mm:` prefix — ioredis applies `keyPrefix: 'mm:'`.
 */
@Injectable()
export class RedisCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private lastFailureLogAt = 0;

  private hits = 0;
  private misses = 0;
  private sets = 0;
  private invalidations = 0;
  private bypasses = 0;
  private errors = 0;

  constructor(@Inject(REDIS_CACHE_CLIENT) private readonly client: Redis | null) {}

  /** True when REDIS_CACHE_ENABLED=true was configured (not whether currently connected). */
  get enabled(): boolean {
    return this.client !== null;
  }

  /** True when the Redis B client is currently connected and ready for commands. */
  get ready(): boolean {
    return this.client !== null && this.client.status === 'ready';
  }

  /** Compute an integer TTL >= 1s with symmetric random jitter. */
  applyJitter(ttlSeconds: number, jitterRatio = DEFAULT_JITTER_RATIO): number {
    const base = Math.max(1, Math.ceil(ttlSeconds));
    const clampedRatio = Math.max(0, Math.min(0.5, jitterRatio));
    if (clampedRatio === 0 || base <= 2) return base;
    const delta = base * clampedRatio;
    const jittered = base + (Math.random() * 2 - 1) * delta;
    return Math.max(1, Math.round(jittered));
  }

  /** Read and JSON-parse a cached value. Returns null on miss, disabled, or error. */
  async get<T>(key: string): Promise<T | null> {
    if (!this.ready || !this.client) return null;
    try {
      const raw = await this.client.get(key);
      if (raw === null) {
        this.misses++;
        return null;
      }
      const parsed = JSON.parse(raw) as T;
      this.hits++;
      return parsed;
    } catch (err) {
      this.errors++;
      this.logFailure('GET', err);
      return null;
    }
  }

  /** JSON-serialize and store a value with TTL + optional jitter. Never throws. */
  async set<T>(
    key: string,
    value: T,
    ttlSeconds: number,
    jitterRatio = DEFAULT_JITTER_RATIO,
  ): Promise<boolean> {
    if (!this.ready || !this.client) return false;
    try {
      const payload = JSON.stringify(value);
      const ttl = this.applyJitter(ttlSeconds, jitterRatio);
      const ok = (await this.client.set(key, payload, 'EX', ttl)) === 'OK';
      if (ok) this.sets++;
      return ok;
    } catch (err) {
      this.errors++;
      this.logFailure('SET', err);
      return false;
    }
  }

  /** Check if a key exists in cache. Returns null when Redis B is unavailable. */
  async exists(key: string): Promise<boolean | null> {
    if (!this.ready || !this.client) return null;
    try {
      return (await this.client.exists(key)) > 0;
    } catch (err) {
      this.errors++;
      this.logFailure('EXISTS', err);
      return null;
    }
  }

  /** Delete one or more exact keys via non-blocking UNLINK. Never throws. */
  async del(...keys: string[]): Promise<number> {
    const valid = keys.filter(Boolean);
    if (valid.length === 0 || !this.ready || !this.client) return 0;
    try {
      const removed = await this.client.unlink(...valid);
      this.invalidations += removed;
      return removed;
    } catch (err) {
      this.errors++;
      this.logFailure('UNLINK', err);
      return 0;
    }
  }

  /**
   * Safe prefix invalidation using cursor-based SCAN + UNLINK (never uses blocking KEYS).
   *
   * Note on ioredis keyPrefix: SCAN's MATCH does not auto-prepend keyPrefix and
   * returns full raw keys (`mm:...`). We match with `mm:<prefix>*` and strip `mm:`
   * before calling `client.unlink(...)` so ioredis does not double-prefix.
   */
  async deleteByPrefix(prefix: string): Promise<number> {
    if (!prefix || !this.ready || !this.client) return 0;
    let totalDeleted = 0;
    try {
      const matchPattern = `${REDIS_KEY_PREFIX}${prefix}*`;
      let cursor = '0';
      let iterations = 0;

      do {
        const [nextCursor, rawKeys] = await this.client.scan(
          cursor,
          'MATCH',
          matchPattern,
          'COUNT',
          100,
        );
        cursor = nextCursor;
        iterations++;

        if (rawKeys.length > 0) {
          const unprefixed = rawKeys.map((k) =>
            k.startsWith(REDIS_KEY_PREFIX) ? k.slice(REDIS_KEY_PREFIX.length) : k,
          );
          const removed = await this.client.unlink(...unprefixed);
          totalDeleted += removed;
        }
      } while (cursor !== '0' && iterations < MAX_SCAN_ITERATIONS);

      this.invalidations += totalDeleted;
      return totalDeleted;
    } catch (err) {
      this.errors++;
      this.logFailure('SCAN/UNLINK', err);
      return totalDeleted;
    }
  }

  /**
   * Cache-aside helper with single-flight stampede protection and staff bypass support.
   *
   * 1. If `options.bypass` is true (e.g., staff caller), calls `loader()` directly.
   * 2. Tries `get<T>(key)` — on hit, returns immediately.
   * 3. On miss (or when cache is unavailable), coalesces concurrent in-process calls
   *    for the same key so only one PostgreSQL query executes.
   * 4. Writes the loaded result to Redis B with jittered TTL.
   */
  async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
    options: CacheGetOrSetOptions<T> = {},
  ): Promise<T> {
    if (options.bypass) {
      this.bypasses++;
      return loader();
    }

    const cached = await this.get<T>(key);
    if (cached !== null) {
      return cached;
    }

    // Single-flight: reuse an in-progress DB fetch for the exact same cache key.
    const pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      return pending;
    }

    const work = (async () => {
      const value = await loader();
      const shouldCache = options.shouldCache ? options.shouldCache(value) : value !== undefined && value !== null;
      if (shouldCache) {
        await this.set(key, value, ttlSeconds, options.jitterRatio);
      }
      return value;
    })().finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, work);
    return work;
  }

  /** Health check probe for Redis B. Bounded by REDIS_CACHE_TIMEOUT_MS; never hangs. */
  async ping(): Promise<boolean> {
    if (!this.client) return false;
    if (typeof this.client.status === 'string' && this.client.status !== 'ready') {
      return false;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pingPromise = this.client.ping();
      pingPromise.catch(() => undefined);
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('RedisCache PING timed out')), REDIS_CACHE_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
      });
      return (await Promise.race([pingPromise, timeoutPromise])) === 'PONG';
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Snapshot of cache metrics since process start. */
  getMetrics(): CacheMetricsSnapshot {
    const lookups = this.hits + this.misses;
    return {
      enabled: this.enabled,
      ready: this.ready,
      hits: this.hits,
      misses: this.misses,
      hitRate: lookups > 0 ? Math.round((this.hits / lookups) * 10000) / 100 : 0,
      sets: this.sets,
      invalidations: this.invalidations,
      bypasses: this.bypasses,
      errors: this.errors,
      inFlightCount: this.inFlight.size,
    };
  }

  /** Reset counters (tests). */
  resetMetrics(): void {
    this.hits = 0;
    this.misses = 0;
    this.sets = 0;
    this.invalidations = 0;
    this.bypasses = 0;
    this.errors = 0;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  /** Command name and error only — never logs keys or values. */
  private logFailure(command: string, err: unknown): void {
    const now = Date.now();
    if (now - this.lastFailureLogAt < FAILURE_LOG_INTERVAL_MS) return;
    this.lastFailureLogAt = now;
    const e = err instanceof Error ? err : new Error(String(err));
    this.logger.warn(`RedisCache ${command} failed — falling back to DB (${e.name}: ${e.message})`);
  }
}
