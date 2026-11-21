import { createHash } from 'crypto';

/**
 * ============================================================
 * Canonical Cache Keys & TTLs (Shared Web + Mobile Catalog Cache)
 * ============================================================
 *
 * All keys are passed WITHOUT the `mm:` prefix — ioredis applies
 * `REDIS_KEY_PREFIX = 'mm:'` automatically, so keys in Redis B look like:
 *   `mm:cache:public:homepage:layouts`
 *   `mm:cache:public:products:169`
 *
 * Security rules:
 * - Public keys hold ONLY non-staff, customer-safe projections (no `cost_price`,
 *   no draft/inactive/deleted products, no user-specific/private data).
 * - User-supplied segments (slugs, search queries) are strictly sanitized or
 *   SHA-256 hashed to prevent cache key injection and poisoning.
 */

/** Sanitize a fixed identifier segment (slug, zone, product_type) against key injection. */
export function sanitizeCacheSegment(raw: string, maxLen = 80): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, maxLen);
  return cleaned || '_';
}

/** Deterministic SHA-256 hash (32 hex chars) for arbitrary user queries (supports Unicode/Bangla safely). */
export function hashCacheQuery(raw: string): string {
  return createHash('sha256')
    .update(String(raw ?? '').trim().toLowerCase(), 'utf8')
    .digest('hex')
    .slice(0, 32);
}

/** Key namespaces used for safe SCAN-based invalidation. */
export const CACHE_PREFIXES = {
  HOMEPAGE_LAYOUTS: 'cache:public:homepage:layouts',
  BANNERS: 'cache:public:banners',
  CATEGORIES: 'cache:public:categories:',
  COLLECTIONS: 'cache:public:collections:',
  PRODUCTS: 'cache:public:products:',
  BRANDS: 'cache:public:brands',
  TAGS: 'cache:public:tags',
  PRODUCT_DISPLAY: 'cache:public:product-display:',
  SEARCH_SUGGESTIONS: 'cache:search:suggestions:',
  SEARCH_POPULAR: 'cache:search:popular:',
  GEO_REVERSE: 'cache:geo:rev:',
  MEDIA_PRESIGNED: 'cache:media:presigned:',
} as const;

function normalizeCoord4(coord: number): string {
  const fixed = Number(coord).toFixed(4);
  return fixed === '-0.0000' ? '0.0000' : fixed;
}

export const CACHE_KEYS = {
  homepageLayouts: () => 'cache:public:homepage:layouts',
  publicBanners: () => 'cache:public:banners',
  publicBannersByZone: (zone: string) =>
    `cache:public:banners:zone:${sanitizeCacheSegment(zone)}`,
  categoriesTree: (includeProductCount: boolean) =>
    includeProductCount
      ? 'cache:public:categories:tree:counts'
      : 'cache:public:categories:tree',
  homepageCollections: (limit: number) =>
    `cache:public:collections:homepage:${Math.max(1, Math.min(100, Math.floor(limit || 10)))}`,
  collectionBySlug: (slug: string) =>
    `cache:public:collections:slug:${sanitizeCacheSegment(slug, 120)}`,
  productDetail: (productId: number) => `cache:public:products:${productId}`,
  productUniqueTags: () => 'cache:public:products:tags',
  brands: () => 'cache:public:brands',
  tags: () => 'cache:public:tags',
  productDisplayTemplates: () => 'cache:public:product-display:templates',
  productDisplayFields: (productType?: string) =>
    productType
      ? `cache:public:product-display:fields:${sanitizeCacheSegment(productType)}`
      : 'cache:public:product-display:fields',
  productDisplayResolved: (productId: number) =>
    `cache:public:product-display:product:${productId}`,
  searchSuggestions: (normalizedQuery: string, limit: number) =>
    `cache:search:suggestions:${hashCacheQuery(normalizedQuery)}:${Math.max(1, Math.min(50, Math.floor(limit || 10)))}`,
  searchPopular: (limit: number, days: number) =>
    `cache:search:popular:${Math.max(1, Math.min(100, Math.floor(limit || 10)))}:${Math.max(1, Math.min(365, Math.floor(days || 30)))}`,
  reverseGeocode: (lat: number, lng: number) =>
    `cache:geo:rev:${normalizeCoord4(lat)}:${normalizeCoord4(lng)}`,
  mediaPresignedUrl: (mediaAssetId: number, expiresIn: number) =>
    `cache:media:presigned:${mediaAssetId}:${Math.max(60, Math.floor(expiresIn || 3600))}`,
  mediaPresignedPrefixForAsset: (mediaAssetId: number) =>
    `cache:media:presigned:${mediaAssetId}:`,
} as const;

/** Base TTLs in seconds (random ±10% jitter is applied by RedisCacheService.set). */
export const CACHE_TTLS = {
  HOMEPAGE_LAYOUTS: 5 * 60,           // 5 min
  PUBLIC_BANNERS: 3 * 60,             // 3 min (2–5 min window)
  CATEGORIES_TREE: 7 * 60,            // 7 min (5–10 min window)
  HOMEPAGE_COLLECTIONS: 150,          // 2.5 min (2–3 min window)
  COLLECTION_DETAIL: 3 * 60,          // 3 min
  BRANDS: 15 * 60,                    // 15 min
  TAGS: 15 * 60,                      // 15 min
  PRODUCT_DISPLAY_TEMPLATES: 20 * 60, // 20 min (15–30 min window)
  PRODUCT_DISPLAY_FIELDS: 20 * 60,    // 20 min (15–30 min window)
  PRODUCT_DISPLAY_RESOLVED: 5 * 60,   // 5 min
  PRODUCT_DETAIL: 2 * 60,             // 2 min
  SEARCH_SUGGESTIONS: 5 * 60,         // 5 min
  SEARCH_POPULAR: 10 * 60,            // 10 min
  REVERSE_GEOCODE: 14 * 24 * 60 * 60, // 14 days (OSM Nominatim rate-limit protection)
  MEDIA_PRESIGNED_MAX: 50 * 60,       // 50 min cap for 1-hour S3 presigned URLs
} as const;
