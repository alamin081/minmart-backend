import { INestApplicationContext, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { isRedisEnabled } from '../redis/redis.client';

const ADAPTER_CONNECT_TIMEOUT_MS = 2_500;

/**
 * Multi-instance Socket.IO Redis Adapter backed by Redis A (`minmart-redis`).
 *
 * - Only activates when `REDIS_ENABLED=true`.
 * - Uses dedicated `pubClient` + `subClient` without `keyPrefix` (the adapter
 *   namespaces channels via `key: 'mm:socket.io'`).
 * - Fails open to Socket.IO's default in-memory adapter if Redis A is unreachable
 *   at startup, so the application never crashes on a Redis outage.
 * - Cleanly closes both Redis connections when the NestJS app shuts down.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(appOrHttpServer: INestApplicationContext) {
    super(appOrHttpServer);
  }

  async connectToRedis(config: ConfigService): Promise<boolean> {
    if (!isRedisEnabled(config)) {
      this.logger.log('Socket.IO Redis adapter disabled (REDIS_ENABLED != true); using default in-memory adapter');
      return false;
    }

    const host = config.get<string>('REDIS_HOST') || '127.0.0.1';
    const port = Number(config.get<string | number>('REDIS_PORT') ?? 6379);
    const password = config.get<string>('REDIS_PASSWORD') || undefined;
    const db = Number(config.get<string | number>('REDIS_DB') ?? 0);

    const pubClient = new Redis({
      host,
      port,
      password,
      db,
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectTimeout: ADAPTER_CONNECT_TIMEOUT_MS,
      retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
    });
    const subClient = pubClient.duplicate({ lazyConnect: true });

    pubClient.on('error', (err) => {
      this.logger.warn(`Socket.IO Redis pubClient error (${err.name}: ${err.message})`);
    });
    subClient.on('error', (err) => {
      this.logger.warn(`Socket.IO Redis subClient error (${err.name}: ${err.message})`);
    });

    try {
      await Promise.race([
        Promise.all([pubClient.connect(), subClient.connect()]),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Socket.IO Redis connect timeout')), ADAPTER_CONNECT_TIMEOUT_MS),
        ),
      ]);

      this.pubClient = pubClient;
      this.subClient = subClient;
      this.adapterConstructor = createAdapter(pubClient, subClient, {
        key: 'mm:socket.io',
      });
      this.logger.log('Socket.IO Redis adapter connected (channel prefix: mm:socket.io)');
      return true;
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(
        `Socket.IO Redis adapter unavailable — falling back to in-memory adapter (${e.message})`,
      );
      pubClient.disconnect();
      subClient.disconnect();
      this.pubClient = null;
      this.subClient = null;
      this.adapterConstructor = null;
      return false;
    }
  }

  get isRedisAdapterActive(): boolean {
    return this.adapterConstructor !== null;
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  override async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.all([
      this.closeClient(this.pubClient),
      this.closeClient(this.subClient),
    ]);
    this.pubClient = null;
    this.subClient = null;
  }

  private async closeClient(client: Redis | null): Promise<void> {
    if (!client) return;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}
