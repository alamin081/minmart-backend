/**
 * Canonical EventEmitter2 event names for catalog & configuration cache invalidation.
 *
 * Existing event names (`product.deleted`, `category.deleted`, `storage.config_changed`, etc.)
 * are preserved verbatim so all current listeners (`CartService`, `PromoBannersService`,
 * `CollectionsService`, `WishlistsService`, `StorageConfigService`) keep working identically.
 */
export const CACHE_EVENTS = {
  PRODUCT_CREATED: 'product.created',
  PRODUCT_UPDATED: 'product.updated',
  PRODUCT_DELETED: 'product.deleted',
  PRODUCT_RESTORED: 'product.restored',

  CATEGORY_CREATED: 'category.created',
  CATEGORY_UPDATED: 'category.updated',
  CATEGORY_DEACTIVATED: 'category.deactivated',
  CATEGORY_DELETED: 'category.deleted',
  CATEGORY_RESTORED: 'category.restored',

  BANNER_UPDATED: 'banner.updated',
  BANNER_RESTORED: 'promo_banner.restored',

  COLLECTION_UPDATED: 'collection.updated',
  COLLECTION_DEACTIVATED: 'collection.deactivated',

  HOMEPAGE_LAYOUT_UPDATED: 'homepage_layout.updated',

  BRAND_UPDATED: 'brand.updated',
  TAG_UPDATED: 'tag.updated',

  PRODUCT_DISPLAY_UPDATED: 'product-display.updated',

  STORAGE_CONFIG_CHANGED: 'storage.config_changed',
  /** Emitted locally when another replica publishes `storage.config_changed` over Redis Pub/Sub. */
  STORAGE_CONFIG_CHANGED_REMOTE: 'storage.config_changed.remote',
} as const;
