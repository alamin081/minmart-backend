import { STAFF_ONLY_FIELDS } from '../../common/serialization/staff-only-fields';

/**
 * Product Type Normalizer — maps free-text product_type values
 * to canonical template keys via lowercase/trim + synonym map.
 *
 * This keeps template resolution robust even when admins type
 * inconsistent values during product creation (e.g. "Food", "GROCERY", "snacks").
 */

const SYNONYM_MAP: Record<string, string> = {
  // food synonyms
  grocery: 'food',
  groceries: 'food',
  snacks: 'food',
  snack: 'food',
  food_item: 'food',
  bakery: 'food',
  dairy: 'food',
  frozen: 'food',
  confectionery: 'food',

  // beverage synonyms
  drinks: 'beverage',
  drink: 'beverage',
  beverages: 'beverage',
  juice: 'beverage',
  water: 'beverage',
  soft_drink: 'beverage',
  tea: 'beverage',
  coffee: 'beverage',

  // electronics synonyms
  phone: 'electronics',
  mobile: 'electronics',
  gadget: 'electronics',
  gadgets: 'electronics',
  appliance: 'electronics',
  appliances: 'electronics',
  electrical: 'electronics',
  tech: 'electronics',

  // cosmetics synonyms
  'face-care': 'cosmetics',
  'skin-care': 'cosmetics',
  skincare: 'cosmetics',
  facecare: 'cosmetics',
  beauty: 'cosmetics',
  makeup: 'cosmetics',
  'personal-care': 'cosmetics',
  personalcare: 'cosmetics',
  'hair-care': 'cosmetics',
  haircare: 'cosmetics',

  // medicine synonyms
  health: 'medicine',
  healthcare: 'medicine',
  'health-care': 'medicine',
  pharma: 'medicine',
  medical: 'medicine',
  supplement: 'medicine',
  supplements: 'medicine',
  vitamin: 'medicine',
  vitamins: 'medicine',

  // fashion synonyms
  clothing: 'fashion',
  clothes: 'fashion',
  apparel: 'fashion',
  garment: 'fashion',
  garments: 'fashion',
  footwear: 'fashion',
  shoes: 'fashion',
  accessories: 'fashion',

  // baby synonyms
  kids: 'baby',
  children: 'baby',
  infant: 'baby',
  toddler: 'baby',
  'baby-care': 'baby',
  babycare: 'baby',

  // cleaning synonyms
  household: 'cleaning',
  'home-care': 'cleaning',
  homecare: 'cleaning',
  detergent: 'cleaning',
  laundry: 'cleaning',
};

/**
 * Normalize a product_type string to a canonical template key.
 *
 * Steps:
 *  1. null/undefined/empty → 'default'
 *  2. lowercase + trim
 *  3. Replace spaces/hyphens with underscores for lookup
 *  4. Check synonym map
 *  5. If the cleaned value IS one of the canonical types, return it directly
 *  6. Otherwise return the cleaned value (may fall through to 'default' at query time)
 */
export function normalizeProductType(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return 'default';

  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');

  // Direct synonym match
  if (SYNONYM_MAP[cleaned]) {
    return SYNONYM_MAP[cleaned];
  }

  // Also check the hyphenated version
  const hyphenated = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (SYNONYM_MAP[hyphenated]) {
    return SYNONYM_MAP[hyphenated];
  }

  // Return as-is (the service will fall through to 'default' if no template matches)
  return cleaned;
}

/** Canonical product types that have seeded templates */
export const CANONICAL_PRODUCT_TYPES = [
  'default',
  'food',
  'beverage',
  'electronics',
  'cosmetics',
  'medicine',
  'fashion',
  'baby',
  'cleaning',
] as const;

/**
 * Fields that must NEVER be exposed to customers, regardless of config.
 * cost_price comes from the response-wide list (T0); sku is blocked only
 * in display configs, since invoices and order snapshots still carry it.
 */
export const SENSITIVE_FIELDS = [...STAFF_ONLY_FIELDS, 'sku'] as const;
