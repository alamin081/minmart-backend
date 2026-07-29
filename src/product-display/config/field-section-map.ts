/**
 * Field → Section Default Mapping
 *
 * Single source of truth: a field is "visible" if and only if it exists
 * in some section's `fields[]` array. This map defines the default section
 * each field belongs to when it is first turned on.
 *
 * ──────────────────────────────────────────────────────────────────────
 * ⚠️  KEY NAME MISMATCHES (reported — not auto-corrected):
 *
 *   1. `pack_size`     → does NOT exist in field_definitions or product entity.
 *                         The existing key is `quantity_unit` (label "Pack Size").
 *                         Kept as-is per user instruction.
 *
 *   2. `product_video` → does NOT exist in field_definitions.
 *                         The existing key is `video_url` (label "Product Video").
 *                         Kept as-is per user instruction.
 * ──────────────────────────────────────────────────────────────────────
 */

// ─── Section Keys ────────────────────────────────────────────────────

export const SECTION_KEYS = [
  'media',
  'highlights',
  'pricing',
  'description',
  'specifications',
  'ingredients_usage',
  'compliance',
  'seller',
  'reviews',
  'additional',
] as const;

export type SectionKey = (typeof SECTION_KEYS)[number];

// ─── Default Section → Field Mapping ─────────────────────────────────

export const DEFAULT_SECTION_FIELDS: Record<SectionKey, readonly string[]> = {
  media: ['gallery', 'model_3d_url'],

  highlights: ['brand', 'key_features', 'quantity_unit', 'country_of_origin', 'pack_size'],

  pricing: ['price', 'compare_at_price'],

  description: ['description'],

  specifications: [
    'item_form',
    'fragrance',
    'material_type_free',
    'packaging_type',
    'model_name',
    'variant_attributes',
    'shelf_life',
  ],

  ingredients_usage: ['ingredients', 'usage_instruction', 'is_hypoallergenic'],

  compliance: ['bsti_approved', 'halal_certified', 'made_in_bangladesh', 'vat_applicable'],

  seller: ['manufacturer_info', 'seller_info', 'disclaimer', 'customer_care_details'],

  reviews: ['average_rating', 'total_reviews'],

  additional: [
    'category',
    'tags',
    'product_type',
    'barcode',
    'promotional_text',
    'custom_badge',
    'downloadable_file',
    'product_video',
  ],
};

// ─── Reverse lookup: field_key → section_key ─────────────────────────

const _fieldToSection = new Map<string, SectionKey>();

for (const [sectionKey, fields] of Object.entries(DEFAULT_SECTION_FIELDS)) {
  for (const fieldKey of fields) {
    _fieldToSection.set(fieldKey, sectionKey as SectionKey);
  }
}

/**
 * Returns the default section key for a given field key.
 * Falls back to `'additional'` if the field is not mapped.
 */
export function getDefaultSectionForField(fieldKey: string): SectionKey {
  return _fieldToSection.get(fieldKey) ?? 'additional';
}
