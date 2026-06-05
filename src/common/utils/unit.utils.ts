import { UnitType, INTEGER_ONLY_UNITS } from '../enums/unit-type.enum';

/**
 * User-facing display labels for each unit type
 */
const UNIT_DISPLAY_LABELS: Record<UnitType, string> = {
  // Weight
  [UnitType.KG]: 'KG',
  [UnitType.GM]: 'GM',
  [UnitType.MG]: 'MG',

  // Volume
  [UnitType.LTR]: 'Ltr',
  [UnitType.ML]: 'ML',

  // Count
  [UnitType.PC]: 'Pcs',
  [UnitType.DOZEN]: 'Dozen',
  [UnitType.PAIR]: 'Pair',

  // Packaging
  [UnitType.PACK]: 'Pack',
  [UnitType.BOX]: 'Box',
  [UnitType.BAG]: 'Bag',
  [UnitType.TRAY]: 'Tray',
  [UnitType.CARTON]: 'Carton',
  [UnitType.BOTTLE]: 'Bottle',
  [UnitType.CAN]: 'Can',
  [UnitType.JAR]: 'Jar',
  [UnitType.TUB]: 'Tub',
  [UnitType.SACHET]: 'Sachet',
  [UnitType.POUCH]: 'Pouch',
  [UnitType.STRIP]: 'Strip',
  [UnitType.BUNCH]: 'Bunch',
  [UnitType.BUNDLE]: 'Bundle',
  [UnitType.SET]: 'Set',
};

/**
 * Get user-facing display label for a unit
 * @example getUnitDisplayLabel(UnitType.KG) => "KG"
 * @example getUnitDisplayLabel(UnitType.PC) => "Pcs"
 */
export function getUnitDisplayLabel(unit: UnitType): string {
  return UNIT_DISPLAY_LABELS[unit] || unit.toUpperCase();
}

/**
 * Format quantity + unit for display with smart number formatting.
 * Removes unnecessary trailing zeros.
 *
 * @example formatUnit(1, UnitType.KG)     => "1 KG"
 * @example formatUnit(500, UnitType.ML)   => "500 ML"
 * @example formatUnit(0.5, UnitType.KG)   => "0.5 KG"
 * @example formatUnit(1.5, UnitType.LTR)  => "1.5 Ltr"
 * @example formatUnit(6, UnitType.PC)     => "6 Pcs"
 * @example formatUnit(1, UnitType.DOZEN)  => "1 Dozen"
 */
export function formatUnit(quantity: number, unit: UnitType): string {
  if (quantity == null || unit == null) return '';

  // Format number: remove unnecessary trailing zeros
  const formatted =
    quantity % 1 === 0
      ? quantity.toString()
      : quantity.toFixed(3).replace(/\.?0+$/, '');

  const label = getUnitDisplayLabel(unit);
  return `${formatted} ${label}`;
}

/**
 * Validate quantity based on unit type.
 * - All units: quantity must be > 0
 * - Count/packaging units: quantity must be a whole number
 * - Weight/volume units: decimals allowed
 *
 * @returns Object with `valid` boolean and optional `error` message
 */
export function validateQuantityForUnit(
  quantity: number,
  unit: UnitType,
): { valid: boolean; error?: string } {
  // Quantity must be positive
  if (quantity <= 0) {
    return {
      valid: false,
      error: 'Quantity must be greater than 0',
    };
  }

  // Check if integer is required for this unit
  if (INTEGER_ONLY_UNITS.includes(unit) && !Number.isInteger(quantity)) {
    return {
      valid: false,
      error: `Quantity must be a whole number for unit "${unit}"`,
    };
  }

  return { valid: true };
}
