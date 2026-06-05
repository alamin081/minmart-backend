import { UnitType } from '../enums/unit-type.enum';
import { getUnitDisplayLabel } from './unit.utils';

/**
 * Conversion factors to base units:
 *   Weight → grams (gm)
 *   Volume → milliliters (ml)
 *   Count  → pieces (pc)
 *   Packaging → self (no inter-conversion)
 */
const CONVERSION_TO_BASE: Record<UnitType, { base: UnitType; factor: number }> = {
  // Weight conversions (base: gram)
  [UnitType.KG]: { base: UnitType.GM, factor: 1000 },
  [UnitType.GM]: { base: UnitType.GM, factor: 1 },
  [UnitType.MG]: { base: UnitType.GM, factor: 0.001 },

  // Volume conversions (base: milliliter)
  [UnitType.LTR]: { base: UnitType.ML, factor: 1000 },
  [UnitType.ML]: { base: UnitType.ML, factor: 1 },

  // Count conversions (base: piece)
  [UnitType.PC]: { base: UnitType.PC, factor: 1 },
  [UnitType.DOZEN]: { base: UnitType.PC, factor: 12 },
  [UnitType.PAIR]: { base: UnitType.PC, factor: 2 },

  // Packaging units — no cross-conversion, each is its own base
  [UnitType.PACK]: { base: UnitType.PACK, factor: 1 },
  [UnitType.BOX]: { base: UnitType.BOX, factor: 1 },
  [UnitType.BAG]: { base: UnitType.BAG, factor: 1 },
  [UnitType.TRAY]: { base: UnitType.TRAY, factor: 1 },
  [UnitType.CARTON]: { base: UnitType.CARTON, factor: 1 },
  [UnitType.BOTTLE]: { base: UnitType.BOTTLE, factor: 1 },
  [UnitType.CAN]: { base: UnitType.CAN, factor: 1 },
  [UnitType.JAR]: { base: UnitType.JAR, factor: 1 },
  [UnitType.TUB]: { base: UnitType.TUB, factor: 1 },
  [UnitType.SACHET]: { base: UnitType.SACHET, factor: 1 },
  [UnitType.POUCH]: { base: UnitType.POUCH, factor: 1 },
  [UnitType.STRIP]: { base: UnitType.STRIP, factor: 1 },
  [UnitType.BUNCH]: { base: UnitType.BUNCH, factor: 1 },
  [UnitType.BUNDLE]: { base: UnitType.BUNDLE, factor: 1 },
  [UnitType.SET]: { base: UnitType.SET, factor: 1 },
};

/**
 * Convert quantity from one unit to another.
 * Returns null if conversion is not possible (incompatible units).
 *
 * @example convertUnit(0.5, UnitType.KG, UnitType.GM) => 500
 * @example convertUnit(1500, UnitType.ML, UnitType.LTR) => 1.5
 * @example convertUnit(1, UnitType.DOZEN, UnitType.PC) => 12
 * @example convertUnit(1, UnitType.KG, UnitType.LTR) => null (incompatible)
 */
export function convertUnit(
  quantity: number,
  fromUnit: UnitType,
  toUnit: UnitType,
): number | null {
  const fromConversion = CONVERSION_TO_BASE[fromUnit];
  const toConversion = CONVERSION_TO_BASE[toUnit];

  if (fromConversion.base !== toConversion.base) {
    return null; // Cannot convert between incompatible unit types
  }

  // Convert: source → base → target
  const baseQuantity = quantity * fromConversion.factor;
  return baseQuantity / toConversion.factor;
}

/**
 * Get normalized quantity in base units for comparison/sorting.
 *
 * @example getNormalizedQuantity(0.5, UnitType.KG) => 500 (grams)
 * @example getNormalizedQuantity(1, UnitType.DOZEN) => 12 (pieces)
 */
export function getNormalizedQuantity(quantity: number, unit: UnitType): number {
  const conversion = CONVERSION_TO_BASE[unit];
  return quantity * conversion.factor;
}

/**
 * Check if two units are compatible for conversion.
 *
 * @example areUnitsCompatible(UnitType.KG, UnitType.GM) => true
 * @example areUnitsCompatible(UnitType.KG, UnitType.LTR) => false
 */
export function areUnitsCompatible(unit1: UnitType, unit2: UnitType): boolean {
  return CONVERSION_TO_BASE[unit1].base === CONVERSION_TO_BASE[unit2].base;
}

/**
 * Get the base unit for a given unit.
 *
 * @example getBaseUnit(UnitType.KG) => UnitType.GM
 * @example getBaseUnit(UnitType.LTR) => UnitType.ML
 */
export function getBaseUnit(unit: UnitType): UnitType {
  return CONVERSION_TO_BASE[unit].base;
}

/**
 * Format quantity with auto-conversion for better display.
 * Automatically converts to the most readable unit.
 *
 * @example formatUnitWithAutoConversion(0.5, UnitType.KG)   => "500 GM"
 * @example formatUnitWithAutoConversion(1500, UnitType.ML)  => "1.5 Ltr"
 * @example formatUnitWithAutoConversion(1000, UnitType.GM)  => "1 KG"
 * @example formatUnitWithAutoConversion(2, UnitType.KG)     => "2 KG"  (no conversion needed)
 */
export function formatUnitWithAutoConversion(
  quantity: number,
  unit: UnitType,
): string {
  if (quantity == null || unit == null) return '';

  let displayQuantity = quantity;
  let displayUnit = unit;

  // Auto-convert small kg to gm
  if (unit === UnitType.KG && quantity < 1) {
    displayQuantity = quantity * 1000;
    displayUnit = UnitType.GM;
  }

  // Auto-convert large gm to kg
  if (unit === UnitType.GM && quantity >= 1000) {
    displayQuantity = quantity / 1000;
    displayUnit = UnitType.KG;
  }

  // Auto-convert small ltr to ml
  if (unit === UnitType.LTR && quantity < 1) {
    displayQuantity = quantity * 1000;
    displayUnit = UnitType.ML;
  }

  // Auto-convert large ml to ltr
  if (unit === UnitType.ML && quantity >= 1000) {
    displayQuantity = quantity / 1000;
    displayUnit = UnitType.LTR;
  }

  // Format the number — remove unnecessary trailing zeros
  const formatted =
    displayQuantity % 1 === 0
      ? displayQuantity.toString()
      : displayQuantity.toFixed(2).replace(/\.?0+$/, '');

  const label = getUnitDisplayLabel(displayUnit);
  return `${formatted} ${label}`;
}

/**
 * Compare two variant quantities for sorting.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 * Returns null if units are incompatible.
 */
export function compareQuantities(
  quantityA: number,
  unitA: UnitType,
  quantityB: number,
  unitB: UnitType,
): number | null {
  if (!areUnitsCompatible(unitA, unitB)) {
    return null; // Cannot compare incompatible units
  }

  const normalizedA = getNormalizedQuantity(quantityA, unitA);
  const normalizedB = getNormalizedQuantity(quantityB, unitB);

  if (normalizedA < normalizedB) return -1;
  if (normalizedA > normalizedB) return 1;
  return 0;
}
