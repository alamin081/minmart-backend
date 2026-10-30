/** DI token for the single shared ioredis client — `null` when Redis is disabled. */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/**
 * Prefix applied by ioredis to every key this application writes, so a
 * shared Redis can be told apart and inspected (`mm:*`).
 */
export const REDIS_KEY_PREFIX = 'mm:';

/**
 * Upper bound on any single Redis call. A command that has not answered
 * by then is treated exactly like a connection error: the caller falls
 * back, it does not wait.
 */
export const REDIS_TIMEOUT_MS = 500;
