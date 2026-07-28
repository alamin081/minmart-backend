/**
 * Source origin for a field definition.
 * Determines where the field value is read from at resolution time.
 */
export enum FieldSource {
  /** Column on the `products` table */
  PRODUCT_CORE = 'PRODUCT_CORE',
  /** Column on the `product_variants` table (resolved from selected/default variant) */
  VARIANT_CORE = 'VARIANT_CORE',
  /** From `product_images` relation */
  MEDIA = 'MEDIA',
  /** From `product_custom_attributes` table — admin-added per-product */
  CUSTOM_ATTRIBUTE = 'CUSTOM_ATTRIBUTE',
}
