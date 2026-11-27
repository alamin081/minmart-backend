import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { createHash } from 'crypto';
import type Redis from 'ioredis';
import { sanitizeCacheSegment } from '../../redis/cache-keys';
import { REDIS_CLIENT } from '../../redis/redis.constants';

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const PROCESSING_LOCK_TTL_SECONDS = 60;
const DEFAULT_RESULT_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const MAX_FALLBACK_ENTRIES = 2_000;

interface IdempotencyRecord<T = unknown> {
  state: 'PROCESSING' | 'COMPLETED';
  payloadHash: string;
  response?: T;
  updatedAt: number;
}

interface MemoryEntry {
  record: IdempotencyRecord;
  expiresAt: number;
}

export interface IdempotencyOptions {
  /** Logical endpoint scope, e.g. `orders:create` or `payments:initiate`. */
  scope: string;
  /** Authenticated caller ID so keys are strictly isolated per user. */
  actorId: number | string;
  /** Raw `Idempotency-Key` header value; when omitted, executes `fn` directly. */
  key?: string | null;
  /** Request payload to fingerprint (prevents reusing one key with different data). */
  payload: unknown;
  /** Completed response retention in seconds (default 24h). */
  ttlSeconds?: number;
}

/** Deterministic JSON stringification with recursively sorted object keys. */
export function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJsonStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJsonStringify(obj[k])}`).join(',')}}`;
}

export function normalizeAndValidateIdempotencyKey(rawKey?: string | null): string | null {
  if (rawKey === undefined || rawKey === null) return null;
  const trimmed = String(rawKey).trim();
  if (!trimmed) return null;
  if (!IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new BadRequestException(
      'Invalid Idempotency-Key header: expected 8-128 characters (letters, digits, ., _, :, -)',
    );
  }
  return trimmed;
}

export function hashIdempotencyPayload(payload: unknown): string {
  return createHash('sha256').update(stableJsonStringify(payload), 'utf8').digest('hex');
}

/**
 * Redis A (`noeviction`, AOF) Checkout & Mutation Idempotency Service.
 *
 * Flow:
 *  1. No `Idempotency-Key` header → runs `fn()` directly (backward-compatible).
 *  2. Invalid key format → 400 BadRequestException.
 *  3. Atomic `SET key {PROCESSING, payloadHash} EX 60 NX`:
 *     - Acquired → executes `fn()`, stores `{COMPLETED, payloadHash, response}` for 24h.
 *       If `fn()` throws, deletes the PROCESSING lock so the client can safely retry.
 *     - Already present:
 *       - Different `payloadHash` → 409 ConflictException (key reuse mismatch).
 *       - `COMPLETED` → returns cached response without re-running `fn()`.
 *       - `PROCESSING` → 409 ConflictException (duplicate concurrent request in flight).
 *  4. When Redis A is disabled or unreachable → bounded in-memory fallback map preserves
 *     duplicate protection inside the instance instead of crashing checkout.
 */
@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);
  private readonly memoryFallback = new Map<string, MemoryEntry>();

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  private normalizeAndValidateKey(rawKey?: string | null): string | null {
    return normalizeAndValidateIdempotencyKey(rawKey);
  }

  private buildRedisKey(scope: string, actorId: number | string, key: string): string {
    const keyHash = createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 40);
    return `idem:${sanitizeCacheSegment(scope, 48)}:${sanitizeCacheSegment(String(actorId), 32)}:${keyHash}`;
  }

  async execute<T>(options: IdempotencyOptions, fn: () => Promise<T>): Promise<T> {
    const validatedKey = this.normalizeAndValidateKey(options.key);
    if (!validatedKey) {
      return fn();
    }

    const redisKey = this.buildRedisKey(options.scope, options.actorId, validatedKey);
    const payloadHash = hashIdempotencyPayload(options.payload);
    const resultTtl = Math.max(60, Math.floor(options.ttlSeconds ?? DEFAULT_RESULT_TTL_SECONDS));

    const claim = await this.claimOrRead<T>(redisKey, payloadHash);
    if (claim.mode === 'replay') {
      return claim.response;
    }

    try {
      const response = await fn();
      await this.markCompleted(redisKey, payloadHash, response, resultTtl, claim.backend);
      return response;
    } catch (err) {
      await this.releaseProcessing(redisKey, claim.backend);
      throw err;
    }
  }

  private async claimOrRead<T>(
    redisKey: string,
    payloadHash: string,
  ): Promise<{ mode: 'claimed'; backend: 'redis' | 'memory' } | { mode: 'replay'; response: T }> {
    const processingRecord: IdempotencyRecord = {
      state: 'PROCESSING',
      payloadHash,
      updatedAt: Date.now(),
    };

    if (this.client) {
      try {
        const acquired = await this.client.set(
          redisKey,
          JSON.stringify(processingRecord),
          'EX',
          PROCESSING_LOCK_TTL_SECONDS,
          'NX',
        );
        if (acquired === 'OK') {
          return { mode: 'claimed', backend: 'redis' };
        }

        const existingRaw = await this.client.get(redisKey);
        if (existingRaw) {
          const existing = JSON.parse(existingRaw) as IdempotencyRecord<T>;
          return this.resolveExistingRecord(existing, payloadHash);
        }
        // Key expired between SET NX and GET — claim once more
        const retry = await this.client.set(
          redisKey,
          JSON.stringify(processingRecord),
          'EX',
          PROCESSING_LOCK_TTL_SECONDS,
          'NX',
        );
        if (retry === 'OK') {
          return { mode: 'claimed', backend: 'redis' };
        }
        throw new ConflictException('A request with this Idempotency-Key is already in progress');
      } catch (err) {
        if (err instanceof ConflictException || err instanceof BadRequestException) {
          throw err;
        }
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.warn(
          `Redis idempotency unavailable — using in-memory fallback (${e.name}: ${e.message})`,
        );
      }
    }

    return this.claimOrReadMemory<T>(redisKey, payloadHash, processingRecord);
  }

  private resolveExistingRecord<T>(
    existing: IdempotencyRecord<T>,
    payloadHash: string,
  ): { mode: 'replay'; response: T } {
    if (existing.payloadHash !== payloadHash) {
      throw new ConflictException(
        'Idempotency-Key was already used with a different request payload',
      );
    }
    if (existing.state === 'COMPLETED') {
      return { mode: 'replay', response: existing.response as T };
    }
    throw new ConflictException('A request with this Idempotency-Key is already in progress');
  }

  private claimOrReadMemory<T>(
    redisKey: string,
    payloadHash: string,
    processingRecord: IdempotencyRecord,
  ): { mode: 'claimed'; backend: 'memory' } | { mode: 'replay'; response: T } {
    const now = Date.now();
    this.pruneMemory(now);

    const existing = this.memoryFallback.get(redisKey);
    if (existing && existing.expiresAt > now) {
      return this.resolveExistingRecord(existing.record as IdempotencyRecord<T>, payloadHash);
    }

    this.memoryFallback.set(redisKey, {
      record: processingRecord,
      expiresAt: now + PROCESSING_LOCK_TTL_SECONDS * 1_000,
    });
    return { mode: 'claimed', backend: 'memory' };
  }

  private async markCompleted<T>(
    redisKey: string,
    payloadHash: string,
    response: T,
    ttlSeconds: number,
    backend: 'redis' | 'memory',
  ): Promise<void> {
    const completed: IdempotencyRecord<T> = {
      state: 'COMPLETED',
      payloadHash,
      response,
      updatedAt: Date.now(),
    };

    if (backend === 'redis' && this.client) {
      try {
        await this.client.set(redisKey, JSON.stringify(completed), 'EX', ttlSeconds);
        return;
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.warn(`Failed to save completed idempotency result in Redis (${e.message})`);
      }
    }

    this.memoryFallback.set(redisKey, {
      record: completed,
      expiresAt: Date.now() + ttlSeconds * 1_000,
    });
  }

  private async releaseProcessing(redisKey: string, backend: 'redis' | 'memory'): Promise<void> {
    if (backend === 'redis' && this.client) {
      try {
        await this.client.del(redisKey);
        return;
      } catch {
        // Lock expires automatically in 60s
      }
    }
    this.memoryFallback.delete(redisKey);
  }

  private pruneMemory(now: number): void {
    if (this.memoryFallback.size < MAX_FALLBACK_ENTRIES) return;
    for (const [k, entry] of this.memoryFallback) {
      if (entry.expiresAt <= now) {
        this.memoryFallback.delete(k);
      }
    }
    if (this.memoryFallback.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.memoryFallback.keys().next().value;
      if (oldest) this.memoryFallback.delete(oldest);
    }
  }
}
