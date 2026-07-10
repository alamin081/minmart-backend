/**
 * ============================================================
 * Pricing Helper — Single source of truth for discount logic
 * ============================================================
 *
 * New Pricing Model:
 *   price           → Current selling price (customer pays this)
 *   compare_at_price → Original / MRP price
 *
 * Discount exists ONLY when: compare_at_price > price
 */

/**
 * Check if a product/variant has an active discount.
 */
export function hasDiscount(
  price: number,
  compareAtPrice?: number | null,
): boolean {
  return compareAtPrice != null && compareAtPrice > price;
}

/**
 * Calculate discount percentage from compare_at_price to selling price.
 * Returns 0 if no valid discount.
 */
export function calculateDiscountPercent(
  price: number,
  compareAtPrice?: number | null,
): number {
  if (!hasDiscount(price, compareAtPrice)) return 0;
  return Math.round(((compareAtPrice! - price) / compareAtPrice!) * 100);
}

/**
 * Get the effective selling price.
 * In the new model, the effective price is always `price` — no discount_price fallback.
 */
export function getEffectivePrice(price: number): number {
  return price;
}
