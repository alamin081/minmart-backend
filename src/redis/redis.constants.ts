/** DI token for the shared Security & Coordination ioredis client (Redis A) — `null` when disabled. */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/** DI token for the shared Application Cache ioredis client (Redis B) — `null` when disabled. */
export const REDIS_CACHE_CLIENT = Symbol('REDIS_CACHE_CLIENT');

/**
 * Prefix applied by ioredis to every key this application writes, so a
 * shared Redis can be told apart and inspected (`mm:*`).
 */
export const REDIS_KEY_PREFIX = 'mm:';

/**
 * Upper bound on any single Security Redis call (Redis A). A command that
 * has not answered by then is treated like a connection error: the caller
 * falls back, it does not wait.
 */
export const REDIS_TIMEOUT_MS = 500;

/**
 * Upper bound on any single Application Cache call (Redis B). Tighter than
 * Redis A so a slow cache never adds noticeable latency to catalog reads.
 */
export const REDIS_CACHE_TIMEOUT_MS = 300;

/** Redis Pub/Sub channel for cross-instance invalidation events (published on Redis A). */
export const CACHE_INVALIDATION_CHANNEL = 'mm:cache:invalidate';
