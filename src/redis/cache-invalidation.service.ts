import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { CACHE_EVENTS } from '../common/events/cache-events';
import { CACHE_KEYS, CACHE_PREFIXES } from './cache-keys';
import { RedisCacheService } from './redis-cache.service';
import { CACHE_INVALIDATION_CHANNEL, REDIS_CLIENT } from './redis.constants';
import { RedisService } from './redis.service';

interface PubSubInvalidationMessage {
  instanceId: string;
  event: string;
  tags: string[];
  ts: number;
}

/**
 * Event-driven Cache Invalidation & Multi-Instance Pub/Sub Coordinator.
 *
 * Flow on admin mutation:
 *   DB update → EventEmitter2 → CacheInvalidationService
 *     1. Immediately invalidates exact keys/prefixes in Redis B (`minmart-redis-cache`)
 *     2. Broadcasts lightweight invalidation notice on Redis A Pub/Sub so peer
 *        replicas flush process-local caches (e.g. `StorageConfigService`)
 *     3. Optionally triggers Next.js on-demand `revalidateTag()` webhook when
 *        `NEXT_REVALIDATE_URL` + `REVALIDATE_SECRET` are configured
 *
 * Every handler is async and error-isolated: a Redis or webhook error can NEVER
 * fail or roll back an admin write.
 */
@Injectable()
export class CacheInvalidationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheInvalidationService.name);
  private readonly instanceId = randomUUID();
  private subClient: Redis | null = null;

  constructor(
    private readonly cache: RedisCacheService,
    private readonly redis: RedisService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redisClient: Redis | null,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.redisClient) return;
    try {
      // Dedicated subscriber connection — Redis SUBSCRIBE blocks normal commands.
      this.subClient = this.redisClient.duplicate({ lazyConnect: true });
      this.subClient.on('error', () => undefined);
      this.subClient.on('message', (channel: string, raw: string) => {
        if (channel !== CACHE_INVALIDATION_CHANNEL) return;
        this.handleRemoteMessage(raw);
      });
      await this.subClient.connect();
      await this.subClient.subscribe(CACHE_INVALIDATION_CHANNEL);
      this.logger.log(`Subscribed to ${CACHE_INVALIDATION_CHANNEL}`);
    } catch (err) {
      this.logger.warn(
        `Pub/Sub invalidation listener inactive (${(err as Error).name}: ${(err as Error).message})`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.subClient) return;
    try {
      await this.subClient.unsubscribe(CACHE_INVALIDATION_CHANNEL);
      await this.subClient.quit();
    } catch {
      this.subClient.disconnect();
    }
    this.subClient = null;
  }

  // ─── Product Events ──────────────────────────────────────────

  @OnEvent(CACHE_EVENTS.PRODUCT_CREATED, { async: true })
  @OnEvent(CACHE_EVENTS.PRODUCT_UPDATED, { async: true })
  @OnEvent(CACHE_EVENTS.PRODUCT_DELETED, { async: true })
  @OnEvent(CACHE_EVENTS.PRODUCT_RESTORED, { async: true })
  async handleProductChanged(payload?: { productId?: number }): Promise<void> {
    await this.safeRun('product', async () => {
      const exactKeys: string[] = [
        CACHE_KEYS.productUniqueTags(),
        CACHE_KEYS.categoriesTree(true),
      ];
      if (payload?.productId) {
        exactKeys.push(
          CACHE_KEYS.productDetail(payload.productId),
          CACHE_KEYS.productDisplayResolved(payload.productId),
        );
      }
      await Promise.all([
        this.cache.del(...exactKeys),
        this.cache.deleteByPrefix(CACHE_PREFIXES.COLLECTIONS),
        this.cache.deleteByPrefix(CACHE_PREFIXES.SEARCH_SUGGESTIONS),
      ]);
      const tags = ['products', 'collections', 'categories'];
      if (payload?.productId) tags.push(`product-${payload.productId}`);
      await this.broadcastAndRevalidate('product.changed', tags);
    });
  }

  // ─── Category Events ─────────────────────────────────────────

  @OnEvent(CACHE_EVENTS.CATEGORY_CREATED, { async: true })
  @OnEvent(CACHE_EVENTS.CATEGORY_UPDATED, { async: true })
  @OnEvent(CACHE_EVENTS.CATEGORY_DEACTIVATED, { async: true })
  @OnEvent(CACHE_EVENTS.CATEGORY_DELETED, { async: true })
  @OnEvent(CACHE_EVENTS.CATEGORY_RESTORED, { async: true })
  async handleCategoryChanged(): Promise<void> {
    await this.safeRun('category', async () => {
      await Promise.all([
        this.cache.deleteByPrefix(CACHE_PREFIXES.CATEGORIES),
        this.cache.deleteByPrefix(CACHE_PREFIXES.BANNERS),
        this.cache.deleteByPrefix(CACHE_PREFIXES.COLLECTIONS),
      ]);
      await this.broadcastAndRevalidate('category.changed', ['categories', 'banners', 'collections']);
    });
  }

  // ─── Banner Events ───────────────────────────────────────────

  @OnEvent(CACHE_EVENTS.BANNER_UPDATED, { async: true })
  @OnEvent(CACHE_EVENTS.BANNER_RESTORED, { async: true })
  async handleBannerChanged(): Promise<void> {
    await this.safeRun('banner', async () => {
      await this.cache.deleteByPrefix(CACHE_PREFIXES.BANNERS);
      await this.broadcastAndRevalidate('banner.changed', ['banners', 'homepage']);
    });
  }

  // ─── Collection Events ───────────────────────────────────────

  @OnEvent(CACHE_EVENTS.COLLECTION_UPDATED, { async: true })
  @OnEvent(CACHE_EVENTS.COLLECTION_DEACTIVATED, { async: true })
  async handleCollectionChanged(): Promise<void> {
    await this.safeRun('collection', async () => {
      await Promise.all([
        this.cache.deleteByPrefix(CACHE_PREFIXES.COLLECTIONS),
        this.cache.deleteByPrefix(CACHE_PREFIXES.BANNERS),
      ]);
      await this.broadcastAndRevalidate('collection.changed', ['collections', 'homepage', 'banners']);
    });
  }

  // ─── Homepage Layout Events ──────────────────────────────────

  @OnEvent(CACHE_EVENTS.HOMEPAGE_LAYOUT_UPDATED, { async: true })
  async handleHomepageLayoutChanged(): Promise<void> {
    await this.safeRun('homepage_layout', async () => {
      await this.cache.del(CACHE_KEYS.homepageLayouts());
      await this.broadcastAndRevalidate('homepage_layout.changed', ['homepage-layouts', 'homepage']);
    });
  }

  // ─── Brand & Tag Events ──────────────────────────────────────

  @OnEvent(CACHE_EVENTS.BRAND_UPDATED, { async: true })
  async handleBrandChanged(): Promise<void> {
    await this.safeRun('brand', async () => {
      await this.cache.del(CACHE_KEYS.brands());
      await this.broadcastAndRevalidate('brand.changed', ['brands']);
    });
  }

  @OnEvent(CACHE_EVENTS.TAG_UPDATED, { async: true })
  async handleTagChanged(): Promise<void> {
    await this.safeRun('tag', async () => {
      await this.cache.del(CACHE_KEYS.tags(), CACHE_KEYS.productUniqueTags());
      await this.broadcastAndRevalidate('tag.changed', ['tags']);
    });
  }

  // ─── Product Display Events ──────────────────────────────────

  @OnEvent(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { async: true })
  async handleProductDisplayChanged(payload?: { productId?: number; scope?: 'all' | 'product' }): Promise<void> {
    await this.safeRun('product-display', async () => {
      if (payload?.scope === 'product' && payload.productId) {
        await this.cache.del(CACHE_KEYS.productDisplayResolved(payload.productId));
        await this.broadcastAndRevalidate('product-display.changed', [`product-${payload.productId}`]);
      } else {
        await this.cache.deleteByPrefix(CACHE_PREFIXES.PRODUCT_DISPLAY);
        await this.broadcastAndRevalidate('product-display.changed', ['product-display', 'products']);
      }
    });
  }

  // ─── Storage Config Events (Cross-Instance In-Memory Sync) ───

  @OnEvent(CACHE_EVENTS.STORAGE_CONFIG_CHANGED, { async: true })
  async handleStorageConfigChanged(): Promise<void> {
    await this.safeRun('storage.config_changed', async () => {
      await this.cache.deleteByPrefix(CACHE_PREFIXES.MEDIA_PRESIGNED);
      await this.publishRemote(CACHE_EVENTS.STORAGE_CONFIG_CHANGED, []);
    });
  }

  // ─── Internal Helpers ────────────────────────────────────────

  private handleRemoteMessage(raw: string): void {
    try {
      const msg = JSON.parse(raw) as PubSubInvalidationMessage;
      if (!msg || msg.instanceId === this.instanceId) return;
      if (msg.event === CACHE_EVENTS.STORAGE_CONFIG_CHANGED) {
        this.eventEmitter?.emit(CACHE_EVENTS.STORAGE_CONFIG_CHANGED_REMOTE);
      }
    } catch {
      // Ignore malformed Pub/Sub frames
    }
  }

  private async broadcastAndRevalidate(event: string, tags: string[]): Promise<void> {
    await Promise.all([
      this.publishRemote(event, tags),
      this.notifyNextRevalidate(tags),
    ]);
  }

  private async publishRemote(event: string, tags: string[]): Promise<void> {
    if (!this.redis.enabled) return;
    const msg: PubSubInvalidationMessage = {
      instanceId: this.instanceId,
      event,
      tags,
      ts: Date.now(),
    };
    await this.redis.publish(CACHE_INVALIDATION_CHANNEL, JSON.stringify(msg));
  }

  /**
   * Optional Next.js on-demand `revalidateTag()` trigger.
   * Inactive unless both `NEXT_REVALIDATE_URL` and `REVALIDATE_SECRET` are set.
   */
  private async notifyNextRevalidate(tags: string[]): Promise<void> {
    const url = this.config?.get<string>('NEXT_REVALIDATE_URL');
    const secret = this.config?.get<string>('REVALIDATE_SECRET');
    if (!url || !secret || tags.length === 0) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-revalidate-secret': secret,
        },
        body: JSON.stringify({ tags }),
        signal: controller.signal,
      });
    } catch (err) {
      this.logger.warn(`Next.js revalidate webhook failed (${(err as Error).name})`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async safeRun(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(
        `Cache invalidation failed for ${label} (${(err as Error).name}: ${(err as Error).message})`,
      );
    }
  }
}
