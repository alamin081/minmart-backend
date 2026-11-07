/**
 * ============================================================
 * B7 — login progressive delay (GAP-03, 07 §9.2–9.6)
 * ============================================================
 *
 * Policy (decision B7-4, option A):
 *
 *   - A FAILED login (wrong password or unknown phone) answers slowly:
 *     the n-th failure for a phone number in the window waits
 *     min(1 s · 2^(n-1), 15 s) — 1, 2, 4, 8, 15, 15 … seconds — before
 *     the 401 is sent. The count is per phone number across all IPs.
 *   - A CORRECT password is never delayed or refused because of failures
 *     somebody else caused: the delay applies to failure responses only,
 *     and nothing ever locks the account.
 *   - Concurrency: one attempt at a time per (phone, client IP). While an
 *     attempt from that pair is being evaluated or its failure is being
 *     delayed, a parallel attempt from the same pair gets 429
 *     LOGIN_RATE_LIMITED with Retry-After — firing requests in parallel
 *     cannot skip the delay. A different IP (the real owner) has its own
 *     pair and is never blocked by it.
 *   - Counters: the failure count expires WINDOW_MS (15 min) after the
 *     most recent failure, and is deleted by a successful login.
 *   - AUTH-2: a cap on FAILED logins per client IP (LOGIN_IP_FAILURE_LIMIT,
 *     default 100 per 15 min, fixed window from the first failure). Over
 *     it, every login from that IP gets 429 LOGIN_RATE_LIMITED with
 *     Retry-After until the window ends — this is what stops one address
 *     from trying many phone numbers. Successful logins never count, so
 *     customers sharing a carrier NAT address do not use it up by signing
 *     in. The check runs before the password is compared (no bcrypt work
 *     for a capped IP). No IP is known ("unknown") → not counted.
 *   - Unknown and known phone numbers go through exactly the same path
 *     (same counter, same delay, same message), so the delay reveals
 *     nothing about which numbers have accounts.
 *
 * Storage: Redis when it is ready (shared by all instances, atomic Lua,
 * Redis' own clock), otherwise this instance's memory — the same
 * fail-open rule as the rate-limit storage. Keys are HMAC-SHA256 of the
 * phone (and IP), keyed from JWT_SECRET: no raw phone number or IP is in
 * any key, and the hash cannot be reversed by enumerating phone numbers
 * without the secret. Nothing here logs a phone, an IP or a key.
 */

import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { createHmac, randomBytes } from 'crypto';
import { REDIS_CLIENT } from '../redis/redis.constants';
import { RATE_LIMITS, limitOf } from '../config/rate-limits';

export const LOGIN_DELAY_BASE_MS = 1_000;
export const LOGIN_DELAY_CAP_MS = 15_000;
/** The failure count lives this long after the most recent failure. */
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;
/** Upper bound for one attempt's evaluation; frees the pair if a process dies mid-attempt. */
export const LOGIN_IN_FLIGHT_MS = 30_000;
/** Extra hold beyond the delay, so the gate outlives the delayed response by a little. */
const HOLD_MARGIN_MS = 1_000;
/** Memory fallback: never hold more entries than this. */
export const MEMORY_MAX_ENTRIES = 100_000;
const FALLBACK_LOG_INTERVAL_MS = 30_000;

/** 429 for a parallel attempt from the same (phone, IP) pair. */
export class LoginRateLimitedException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super({ statusCode: HttpStatus.TOO_MANY_REQUESTS, message: 'LOGIN_RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** Delay for the n-th failure (n ≥ 1). */
export function failureDelayMs(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(LOGIN_DELAY_BASE_MS * 2 ** (n - 1), LOGIN_DELAY_CAP_MS);
}

type BeginResult = { allowed: true } | { allowed: false; retryAfterMs: number };

/** One storage backend. Every method is atomic for its keys. */
interface AttemptStore {
  begin(pairKey: string, phoneKey: string): Promise<BeginResult>;
  /** Count a failure; returns the delay to apply (and the count) and holds the pair until it has passed. */
  fail(phoneKey: string, pairKey: string): Promise<FailOutcome>;
  release(pairKey: string): Promise<void>;
  succeed(phoneKey: string, pairKey: string): Promise<void>;
  /** AUTH-2: failed logins from one IP in the current window, and ms until the window ends. */
  ipFailures(ipKey: string): Promise<{ count: number; ttlMs: number }>;
  /** AUTH-2: count one failed login for the IP (fixed window from the first). */
  ipFail(ipKey: string, windowMs: number): Promise<void>;
}

// ─── Redis (atomic, Redis clock) ─────────────────────────────

const LUA_NOW = `local t = redis.call('TIME') local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)`;

/**
 * KEYS[1]=pair KEYS[2]=phone  ARGV: inFlightMs, base, cap, marginMs → {1} allowed | {0, waitMs}
 *
 * B7b-1: the pair records its state — 'e' while an attempt is being
 * evaluated, 'd' while a failure is being delayed. During 'd' the wait
 * is exact. During 'e' the outcome is not known yet; the attempt either
 * succeeds (gate freed within the evaluation time) or fails and is held
 * for the next failure's delay, so the wait reported is that delay plus
 * the margin — never the 30 s safety hold, which only matters if a
 * process dies mid-attempt.
 */
const LUA_BEGIN = `${LUA_NOW}
local nb = tonumber(redis.call('HGET', KEYS[1], 'nb') or '0')
if nb > now then
  local wait = nb - now
  if redis.call('HGET', KEYS[1], 'st') == 'e' then
    local c = tonumber(redis.call('HGET', KEYS[2], 'c') or '0')
    local hint = math.floor(math.min(tonumber(ARGV[2]) * 2 ^ c, tonumber(ARGV[3]))) + tonumber(ARGV[4])
    if hint < wait then wait = hint end
  end
  return {0, wait}
end
redis.call('HSET', KEYS[1], 'nb', now + tonumber(ARGV[1]), 'st', 'e')
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
return {1, 0}`;

/** KEYS[1]=phone KEYS[2]=pair  ARGV: base, cap, windowMs, marginMs → {delayMs, failures} */
const LUA_FAIL = `${LUA_NOW}
local c = redis.call('HINCRBY', KEYS[1], 'c', 1)
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[3]))
local d = math.floor(math.min(tonumber(ARGV[1]) * 2 ^ (c - 1), tonumber(ARGV[2])))
local hold = d + tonumber(ARGV[4])
redis.call('HSET', KEYS[2], 'nb', now + hold, 'st', 'd')
redis.call('PEXPIRE', KEYS[2], hold)
return {d, c}`;

/** AUTH-2: KEYS[1]=ip ARGV: windowMs. The window starts at the first failure. */
const LUA_IP_FAIL = `local c = redis.call('INCR', KEYS[1])
if c == 1 or redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1])) end
return c`;

/** B7b-2: the delay to apply and the phone's failure count in the window. */
export interface FailOutcome {
  delayMs: number;
  /** 0 when the store could not say (e.g. both stores failed) */
  failures: number;
}

class RedisAttemptStore implements AttemptStore {
  constructor(private readonly client: Redis) {}

  async begin(pairKey: string, phoneKey: string): Promise<BeginResult> {
    const [ok, wait] = (await this.client.eval(
      LUA_BEGIN, 2, pairKey, phoneKey,
      LOGIN_IN_FLIGHT_MS, LOGIN_DELAY_BASE_MS, LOGIN_DELAY_CAP_MS, HOLD_MARGIN_MS,
    )) as [number, number];
    return ok === 1 ? { allowed: true } : { allowed: false, retryAfterMs: Number(wait) };
  }

  async fail(phoneKey: string, pairKey: string): Promise<FailOutcome> {
    const r = await this.client.eval(
      LUA_FAIL, 2, phoneKey, pairKey,
      LOGIN_DELAY_BASE_MS, LOGIN_DELAY_CAP_MS, LOGIN_FAILURE_WINDOW_MS, HOLD_MARGIN_MS,
    );
    // {d, c} since B7b-2; a bare number (pre-B7b-2 script) still reads as the delay.
    return Array.isArray(r) ? { delayMs: Number(r[0]), failures: Number(r[1]) } : { delayMs: Number(r), failures: 0 };
  }

  async release(pairKey: string): Promise<void> {
    await this.client.del(pairKey);
  }

  async succeed(phoneKey: string, pairKey: string): Promise<void> {
    await this.client.del(phoneKey, pairKey);
  }

  async ipFailures(ipKey: string): Promise<{ count: number; ttlMs: number }> {
    const [count, ttl] = await Promise.all([this.client.get(ipKey), this.client.pttl(ipKey)]);
    return { count: Number(count ?? 0), ttlMs: Math.max(0, Number(ttl)) };
  }

  async ipFail(ipKey: string, windowMs: number): Promise<void> {
    await this.client.eval(LUA_IP_FAIL, 1, ipKey, windowMs);
  }
}

// ─── Memory (this instance; synchronous, therefore atomic) ───

interface MemoryEntry {
  c: number;
  nb: number;
  expiresAt: number;
  /** gate state: 'e' evaluating, 'd' failure delay (see LUA_BEGIN) */
  st?: 'e' | 'd';
}

export class MemoryAttemptStore implements AttemptStore {
  readonly entries = new Map<string, MemoryEntry>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string): MemoryEntry | undefined {
    const e = this.entries.get(key);
    if (e && e.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e;
  }

  private put(key: string, e: MemoryEntry): void {
    this.entries.delete(key); // re-insert: Map order = least recently written first
    this.entries.set(key, e);
    if (this.entries.size > MEMORY_MAX_ENTRIES) this.prune();
  }

  /** Drop expired entries; if still over the cap, the oldest-written tenth. */
  private prune(): void {
    const t = this.now();
    for (const [k, e] of this.entries) if (e.expiresAt <= t) this.entries.delete(k);
    let excess = this.entries.size - Math.floor(MEMORY_MAX_ENTRIES * 0.9);
    for (const k of this.entries.keys()) {
      if (excess-- <= 0) break;
      this.entries.delete(k);
    }
  }

  async begin(pairKey: string, phoneKey: string): Promise<BeginResult> {
    const t = this.now();
    const e = this.live(pairKey);
    if (e && e.nb > t) {
      let wait = e.nb - t;
      if (e.st === 'e') {
        const next = failureDelayMs((this.live(phoneKey)?.c ?? 0) + 1) + HOLD_MARGIN_MS;
        wait = Math.min(wait, next);
      }
      return { allowed: false, retryAfterMs: wait };
    }
    this.put(pairKey, { c: 0, nb: t + LOGIN_IN_FLIGHT_MS, expiresAt: t + LOGIN_IN_FLIGHT_MS, st: 'e' });
    return { allowed: true };
  }

  async fail(phoneKey: string, pairKey: string): Promise<FailOutcome> {
    const t = this.now();
    const c = (this.live(phoneKey)?.c ?? 0) + 1;
    this.put(phoneKey, { c, nb: 0, expiresAt: t + LOGIN_FAILURE_WINDOW_MS });
    const d = failureDelayMs(c);
    const hold = d + HOLD_MARGIN_MS;
    this.put(pairKey, { c: 0, nb: t + hold, expiresAt: t + hold, st: 'd' });
    return { delayMs: d, failures: c };
  }

  async release(pairKey: string): Promise<void> {
    this.entries.delete(pairKey);
  }

  async succeed(phoneKey: string, pairKey: string): Promise<void> {
    this.entries.delete(phoneKey);
    this.entries.delete(pairKey);
  }

  async ipFailures(ipKey: string): Promise<{ count: number; ttlMs: number }> {
    const e = this.live(ipKey);
    return e ? { count: e.c, ttlMs: Math.max(0, e.expiresAt - this.now()) } : { count: 0, ttlMs: 0 };
  }

  async ipFail(ipKey: string, windowMs: number): Promise<void> {
    const e = this.live(ipKey);
    const t = this.now();
    this.put(ipKey, { c: (e?.c ?? 0) + 1, nb: 0, expiresAt: e ? e.expiresAt : t + windowMs });
  }
}

// ─── The service ─────────────────────────────────────────────

/** One login attempt holding its gate. Call fail() or succeed(), then always release(). */
export interface LoginAttempt {
  /** Count the failure and wait out its delay. Resolves to the phone's failure count in the window (0 if unknown). */
  fail(): Promise<number>;
  /** Clear the phone's failure count. */
  succeed(): Promise<void>;
  /** Free the (phone, IP) gate. Idempotent; never throws. */
  release(): Promise<void>;
}

@Injectable()
export class LoginAttemptsService {
  private readonly logger = new Logger('LoginAttempts');
  private readonly hmacKey: Buffer;
  private readonly redisStore: RedisAttemptStore | null;
  readonly memory: MemoryAttemptStore;
  private lastFallbackLogAt = 0;

  constructor(
    @Optional() @Inject(REDIS_CLIENT) private readonly client: Redis | null,
    @Optional() config?: ConfigService,
    @Optional() memory?: MemoryAttemptStore,
  ) {
    const secret = config?.get<string>('JWT_SECRET');
    // Without JWT_SECRET (unit tests only — the app refuses to start
    // without it) a per-process key still hashes; it just is not shared.
    this.hmacKey = createHmac('sha256', secret || randomBytes(32)).update('mm:login-attempts:v1').digest();
    this.redisStore = client ? new RedisAttemptStore(client) : null;
    this.memory = memory ?? new MemoryAttemptStore();
  }

  /**
   * Take the (phone, IP) gate. Throws LoginRateLimitedException (429)
   * when an attempt from the same pair is still in flight or delayed.
   */
  async begin(phone: string, clientIp: string | undefined): Promise<LoginAttempt> {
    const phoneId = this.hash(`p|${String(phone ?? '').trim()}`);
    const phoneKey = `login:fail:${phoneId}`;
    const pairKey = `login:gate:${this.hash(`a|${phoneId}|${clientIp || 'unknown'}`)}`;
    const ipKey = clientIp && clientIp !== 'unknown' ? `login:ipfail:${this.hash(`i|${clientIp}`)}` : undefined;
    const ipSpec = RATE_LIMITS.loginIpFailures;

    // AUTH-2: per-IP failure cap, before the gate and before any bcrypt work.
    // Its own fallback: a failing IP counter never moves the gate to memory.
    if (ipKey) {
      const ip = await this.ipCall((s) => s.ipFailures(ipKey));
      if (ip && ip.count >= limitOf(ipSpec)) {
        throw new LoginRateLimitedException(Math.max(1, Math.ceil(ip.ttlMs / 1000)));
      }
    }

    let store = this.pick();
    let result: BeginResult;
    try {
      result = await store.begin(pairKey, phoneKey);
    } catch (err) {
      this.logFallback(err);
      store = this.memory;
      result = await store.begin(pairKey, phoneKey);
    }
    if (!result.allowed) {
      throw new LoginRateLimitedException(Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
    }

    // The same store for the rest of this attempt, falling back per call.
    const call = async <T>(fn: (s: AttemptStore) => Promise<T>): Promise<T> => {
      try {
        return await fn(store);
      } catch (err) {
        if (store === this.memory) throw err;
        this.logFallback(err);
        return fn(this.memory);
      }
    };
    let released = false;
    return {
      fail: async () => {
        // Never turns the 401 into a 500: if no store can count, the
        // first-failure delay still applies.
        const outcome = await call((s) => s.fail(phoneKey, pairKey)).catch(
          (): FailOutcome => ({ delayMs: LOGIN_DELAY_BASE_MS, failures: 0 }),
        );
        if (ipKey) await this.ipCall((s) => s.ipFail(ipKey, ipSpec.ttlMs));
        await this.sleep(outcome.delayMs);
        return outcome.failures;
      },
      succeed: async () => {
        await call((s) => s.succeed(phoneKey, pairKey)).catch(() => undefined);
        released = true;
      },
      release: async () => {
        if (released) return;
        released = true;
        await call((s) => s.release(pairKey)).catch(() => undefined);
      },
    };
  }

  /** AUTH-2: an IP-counter call on the shared store, else memory; undefined if both fail. */
  private async ipCall<T>(fn: (s: AttemptStore) => Promise<T>): Promise<T | undefined> {
    const store = this.pick();
    try {
      return await fn(store);
    } catch (err) {
      if (store === this.memory) return undefined;
      this.logFallback(err);
      return fn(this.memory).catch(() => undefined);
    }
  }

  /** Overridable in tests. */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private pick(): AttemptStore {
    return this.redisStore && this.client?.status === 'ready' ? this.redisStore : this.memory;
  }

  private hash(value: string): string {
    return createHmac('sha256', this.hmacKey).update(value).digest('hex');
  }

  private logFallback(err: unknown): void {
    const now = Date.now();
    if (now - this.lastFallbackLogAt < FALLBACK_LOG_INTERVAL_MS) return;
    this.lastFallbackLogAt = now;
    const e = err instanceof Error ? err : new Error(String(err));
    this.logger.warn(`Redis login-attempt storage failed — counting in memory (${e.name}: ${e.message})`);
  }
}
