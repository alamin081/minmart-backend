/**
 * Predefined product tags for filtering and curated lists.
 * New tags can be added without schema changes.
 */
export enum ProductTagType {
  ORGANIC = 'organic',
  NEW = 'new',
  BESTSELLER = 'bestseller',
  PREMIUM = 'premium',
  SALE = 'sale',
  IMPORTED = 'imported',
  LOCAL = 'local',
  FEATURED = 'featured',
  SEASONAL = 'seasonal',
}

/** All valid tag values for validation */
export const VALID_PRODUCT_TAGS = Object.values(ProductTagType);
