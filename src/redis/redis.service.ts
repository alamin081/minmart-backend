import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT, REDIS_TIMEOUT_MS } from './redis.constants';

/** Repeated command failures are logged at most once per this window. */
const FAILURE_LOG_INTERVAL_MS = 30_000;

/**
 * Thin, never-throwing wrapper over the shared ioredis client.
 *
 * Every method reports "unavailable" instead of throwing — disabled,
 * disconnected, timed out, or refused (e.g. OOM under the noeviction
 * policy) all look the same to the caller, which then falls back.
 * Nothing returned here claims a write succeeded unless Redis said OK.
 *
 * Keys are given WITHOUT the `mm:` prefix; the client adds it.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private lastFailureLogAt = 0;

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  /** True when REDIS_ENABLED was set — not whether it is reachable now. */
  get enabled(): boolean {
    return this.client !== null;
  }

  /** SET key value EX ttl. True only when Redis acknowledged with OK. */
  async setWithTtl(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (!this.client) return false;
    try {
      const ttl = Math.max(1, Math.ceil(ttlSeconds));
      return (await this.client.set(key, value, 'EX', ttl)) === 'OK';
    } catch (err) {
      this.logFailure('SET', err);
      return false;
    }
  }

  /** true / false when Redis answered; null when it could not. */
  async exists(key: string): Promise<boolean | null> {
    if (!this.client) return null;
    try {
      return (await this.client.exists(key)) > 0;
    } catch (err) {
      this.logFailure('EXISTS', err);
      return null;
    }
  }

  /** True when Redis answered PONG within REDIS_TIMEOUT_MS. Never hangs on outage. */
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
        timer = setTimeout(() => reject(new Error('Redis PING timed out')), REDIS_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
      });
      return (await Promise.race([pingPromise, timeoutPromise])) === 'PONG';
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Publish a lightweight Pub/Sub message on Redis A. Never throws. */
  async publish(channel: string, message: string): Promise<boolean> {
    if (!this.client || this.client.status !== 'ready') return false;
    try {
      await this.client.publish(channel, message);
      return true;
    } catch (err) {
      this.logFailure('PUBLISH', err);
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  /** Command name and error only — never the key or the value. */
  private logFailure(command: string, err: unknown): void {
    const now = Date.now();
    if (now - this.lastFailureLogAt < FAILURE_LOG_INTERVAL_MS) return;
    this.lastFailureLogAt = now;
    const e = err instanceof Error ? err : new Error(String(err));
    this.logger.warn(`Redis ${command} failed — caller falls back (${e.name}: ${e.message})`);
  }
}
