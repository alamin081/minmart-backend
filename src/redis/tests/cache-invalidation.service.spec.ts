import { EventEmitter2 } from '@nestjs/event-emitter';
import { CacheInvalidationService } from '../cache-invalidation.service';
import { CACHE_KEYS, CACHE_PREFIXES } from '../cache-keys';
import { CACHE_EVENTS } from '../../common/events/cache-events';
import { ProductsService } from '../../products/products.service';
import { RedisCacheService } from '../redis-cache.service';
import { Role } from '../../common/enums/role.enum';

describe('CacheInvalidationService', () => {
  function build() {
    const cache = {
      del: jest.fn().mockResolvedValue(1),
      deleteByPrefix: jest.fn().mockResolvedValue(2),
    };
    const redis = {
      enabled: true,
      publish: jest.fn().mockResolvedValue(true),
    };
    const emitter = new EventEmitter2();
    const service = new CacheInvalidationService(cache as never, redis as never, null, emitter);
    return { service, cache, redis, emitter };
  }

  it('invalidates product detail, product-display, tags, category counts, collections and search suggestions on product update', async () => {
    const { service, cache, redis } = build();
    await service.handleProductChanged({ productId: 42 });

    expect(cache.del).toHaveBeenCalledWith(
      CACHE_KEYS.productUniqueTags(),
      CACHE_KEYS.categoriesTree(true),
      CACHE_KEYS.productDetail(42),
      CACHE_KEYS.productDisplayResolved(42),
    );
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.COLLECTIONS);
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.SEARCH_SUGGESTIONS);
    expect(redis.publish).toHaveBeenCalledTimes(1);
  });

  it('invalidates categories, banners, and collections on category change', async () => {
    const { service, cache } = build();
    await service.handleCategoryChanged();

    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.CATEGORIES);
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.BANNERS);
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.COLLECTIONS);
  });

  it('invalidates only targeted product display key when scope=product', async () => {
    const { service, cache } = build();
    await service.handleProductDisplayChanged({ productId: 7, scope: 'product' });

    expect(cache.del).toHaveBeenCalledWith(CACHE_KEYS.productDisplayResolved(7));
    expect(cache.deleteByPrefix).not.toHaveBeenCalled();
  });

  it('invalidates all product-display keys when scope=all (template update)', async () => {
    const { service, cache } = build();
    await service.handleProductDisplayChanged({ scope: 'all' });

    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.PRODUCT_DISPLAY);
  });

  it('invalidates homepage layouts, brands, tags, banners and collections on their respective events', async () => {
    const { service, cache } = build();
    await service.handleHomepageLayoutChanged();
    await service.handleBrandChanged();
    await service.handleTagChanged();
    await service.handleBannerChanged();
    await service.handleCollectionChanged();

    expect(cache.del).toHaveBeenCalledWith(CACHE_KEYS.homepageLayouts());
    expect(cache.del).toHaveBeenCalledWith(CACHE_KEYS.brands());
    expect(cache.del).toHaveBeenCalledWith(CACHE_KEYS.tags(), CACHE_KEYS.productUniqueTags());
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.BANNERS);
    expect(cache.deleteByPrefix).toHaveBeenCalledWith(CACHE_PREFIXES.COLLECTIONS);
  });
});

describe('ProductsService.findOneForViewer — shared public cache & staff bypass', () => {
  it('strips cost_price before caching for public/customer viewers and bypasses cache for staff', async () => {
    const rawStore = new Map<string, string>();
    const mockClient = {
      status: 'ready',
      get: jest.fn(async (k: string) => rawStore.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        rawStore.set(k, v);
        return 'OK';
      }),
    };
    const cache = new RedisCacheService(mockClient as never);
    const productRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 10,
        name: 'Miniket Rice',
        status: 'ACTIVE',
        variants: [{ id: 1, name: '5kg', price: 420, cost_price: 350, is_active: true }],
        images: [],
      }),
    };
    const svc = new ProductsService(
      productRepo as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      new EventEmitter2(),
      cache,
    );

    // 1. Customer (anonymous / mobile / web) -> cache MISS, populates Redis WITHOUT cost_price
    const pub1 = await svc.findOneForViewer(10, undefined);
    expect(pub1.variants[0].cost_price).toBeUndefined();
    expect(rawStore.get(CACHE_KEYS.productDetail(10))).not.toContain('cost_price');

    // 2. Second customer request -> cache HIT, DB not called again
    const pub2 = await svc.findOneForViewer(10, { sub: 99, role: Role.USER } as never);
    expect(pub2.name).toBe('Miniket Rice');
    expect(productRepo.findOne).toHaveBeenCalledTimes(1);

    // 3. Staff request -> bypasses public cache, reads fresh DB WITH cost_price
    const staffView = await svc.findOneForViewer(10, { sub: 1, role: Role.ADMIN } as never);
    expect(staffView.variants[0].cost_price).toBe(350);
    expect(productRepo.findOne).toHaveBeenCalledTimes(2);
    expect(cache.getMetrics().bypasses).toBe(1);
  });
});
