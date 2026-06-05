import { UnitType } from '../../common/enums/unit-type.enum';
import { formatUnit, validateQuantityForUnit, getUnitDisplayLabel } from '../../common/utils/unit.utils';
import {
  convertUnit,
  getNormalizedQuantity,
  areUnitsCompatible,
  formatUnitWithAutoConversion,
  compareQuantities,
  getBaseUnit,
} from '../../common/utils/unit-conversion.utils';

// ═══════════════════════════════════════════════════════════════
// formatUnit()
// ═══════════════════════════════════════════════════════════════

describe('formatUnit', () => {
  it('should format weight units', () => {
    expect(formatUnit(1, UnitType.KG)).toBe('1 KG');
    expect(formatUnit(5, UnitType.KG)).toBe('5 KG');
    expect(formatUnit(0.5, UnitType.KG)).toBe('0.5 KG');
    expect(formatUnit(500, UnitType.GM)).toBe('500 GM');
    expect(formatUnit(100, UnitType.MG)).toBe('100 MG');
  });

  it('should format volume units', () => {
    expect(formatUnit(1, UnitType.LTR)).toBe('1 Ltr');
    expect(formatUnit(1.5, UnitType.LTR)).toBe('1.5 Ltr');
    expect(formatUnit(500, UnitType.ML)).toBe('500 ML');
    expect(formatUnit(250, UnitType.ML)).toBe('250 ML');
  });

  it('should format count units', () => {
    expect(formatUnit(6, UnitType.PC)).toBe('6 Pcs');
    expect(formatUnit(1, UnitType.DOZEN)).toBe('1 Dozen');
    expect(formatUnit(2, UnitType.PAIR)).toBe('2 Pair');
  });

  it('should format packaging units', () => {
    expect(formatUnit(1, UnitType.PACK)).toBe('1 Pack');
    expect(formatUnit(1, UnitType.BOX)).toBe('1 Box');
    expect(formatUnit(1, UnitType.BOTTLE)).toBe('1 Bottle');
    expect(formatUnit(3, UnitType.CAN)).toBe('3 Can');
    expect(formatUnit(1, UnitType.JAR)).toBe('1 Jar');
    expect(formatUnit(1, UnitType.BUNCH)).toBe('1 Bunch');
    expect(formatUnit(2, UnitType.SACHET)).toBe('2 Sachet');
  });

  it('should remove trailing zeros from decimals', () => {
    expect(formatUnit(1.0, UnitType.KG)).toBe('1 KG');
    expect(formatUnit(2.50, UnitType.KG)).toBe('2.5 KG');
  });

  it('should handle null/undefined gracefully', () => {
    expect(formatUnit(null as any, UnitType.KG)).toBe('');
    expect(formatUnit(1, null as any)).toBe('');
  });
});

// ═══════════════════════════════════════════════════════════════
// getUnitDisplayLabel()
// ═══════════════════════════════════════════════════════════════

describe('getUnitDisplayLabel', () => {
  it('should return correct labels', () => {
    expect(getUnitDisplayLabel(UnitType.KG)).toBe('KG');
    expect(getUnitDisplayLabel(UnitType.GM)).toBe('GM');
    expect(getUnitDisplayLabel(UnitType.LTR)).toBe('Ltr');
    expect(getUnitDisplayLabel(UnitType.ML)).toBe('ML');
    expect(getUnitDisplayLabel(UnitType.PC)).toBe('Pcs');
    expect(getUnitDisplayLabel(UnitType.DOZEN)).toBe('Dozen');
    expect(getUnitDisplayLabel(UnitType.BOTTLE)).toBe('Bottle');
    expect(getUnitDisplayLabel(UnitType.BUNCH)).toBe('Bunch');
  });
});

// ═══════════════════════════════════════════════════════════════
// validateQuantityForUnit()
// ═══════════════════════════════════════════════════════════════

describe('validateQuantityForUnit', () => {
  it('should accept valid decimal quantities for weight units', () => {
    expect(validateQuantityForUnit(0.5, UnitType.KG)).toEqual({ valid: true });
    expect(validateQuantityForUnit(1.5, UnitType.KG)).toEqual({ valid: true });
    expect(validateQuantityForUnit(250, UnitType.GM)).toEqual({ valid: true });
    expect(validateQuantityForUnit(0.5, UnitType.LTR)).toEqual({ valid: true });
  });

  it('should accept valid integer quantities for count units', () => {
    expect(validateQuantityForUnit(6, UnitType.PC)).toEqual({ valid: true });
    expect(validateQuantityForUnit(1, UnitType.DOZEN)).toEqual({ valid: true });
    expect(validateQuantityForUnit(2, UnitType.PAIR)).toEqual({ valid: true });
    expect(validateQuantityForUnit(1, UnitType.BOX)).toEqual({ valid: true });
    expect(validateQuantityForUnit(3, UnitType.BOTTLE)).toEqual({ valid: true });
  });

  it('should reject decimal quantities for integer-only units', () => {
    const result1 = validateQuantityForUnit(0.5, UnitType.PC);
    expect(result1.valid).toBe(false);
    expect(result1.error).toContain('whole number');

    const result2 = validateQuantityForUnit(1.5, UnitType.DOZEN);
    expect(result2.valid).toBe(false);

    const result3 = validateQuantityForUnit(2.3, UnitType.BOX);
    expect(result3.valid).toBe(false);

    const result4 = validateQuantityForUnit(0.5, UnitType.BOTTLE);
    expect(result4.valid).toBe(false);
  });

  it('should reject zero or negative quantities', () => {
    expect(validateQuantityForUnit(0, UnitType.KG).valid).toBe(false);
    expect(validateQuantityForUnit(-1, UnitType.KG).valid).toBe(false);
    expect(validateQuantityForUnit(-0.5, UnitType.PC).valid).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════
// convertUnit()
// ═══════════════════════════════════════════════════════════════

describe('convertUnit', () => {
  it('should convert weight units', () => {
    expect(convertUnit(1, UnitType.KG, UnitType.GM)).toBe(1000);
    expect(convertUnit(500, UnitType.GM, UnitType.KG)).toBe(0.5);
    expect(convertUnit(1, UnitType.KG, UnitType.MG)).toBe(1000000);
    expect(convertUnit(1000, UnitType.MG, UnitType.GM)).toBe(1);
  });

  it('should convert volume units', () => {
    expect(convertUnit(1, UnitType.LTR, UnitType.ML)).toBe(1000);
    expect(convertUnit(500, UnitType.ML, UnitType.LTR)).toBe(0.5);
    expect(convertUnit(1500, UnitType.ML, UnitType.LTR)).toBe(1.5);
  });

  it('should convert count units', () => {
    expect(convertUnit(1, UnitType.DOZEN, UnitType.PC)).toBe(12);
    expect(convertUnit(12, UnitType.PC, UnitType.DOZEN)).toBe(1);
    expect(convertUnit(1, UnitType.PAIR, UnitType.PC)).toBe(2);
  });

  it('should return null for incompatible units', () => {
    expect(convertUnit(1, UnitType.KG, UnitType.LTR)).toBeNull();
    expect(convertUnit(1, UnitType.PC, UnitType.KG)).toBeNull();
    expect(convertUnit(1, UnitType.ML, UnitType.GM)).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════
// areUnitsCompatible()
// ═══════════════════════════════════════════════════════════════

describe('areUnitsCompatible', () => {
  it('should return true for compatible units', () => {
    expect(areUnitsCompatible(UnitType.KG, UnitType.GM)).toBe(true);
    expect(areUnitsCompatible(UnitType.KG, UnitType.MG)).toBe(true);
    expect(areUnitsCompatible(UnitType.LTR, UnitType.ML)).toBe(true);
    expect(areUnitsCompatible(UnitType.PC, UnitType.DOZEN)).toBe(true);
    expect(areUnitsCompatible(UnitType.PC, UnitType.PAIR)).toBe(true);
  });

  it('should return false for incompatible units', () => {
    expect(areUnitsCompatible(UnitType.KG, UnitType.LTR)).toBe(false);
    expect(areUnitsCompatible(UnitType.PC, UnitType.KG)).toBe(false);
    expect(areUnitsCompatible(UnitType.BOTTLE, UnitType.BOX)).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════
// getBaseUnit()
// ═══════════════════════════════════════════════════════════════

describe('getBaseUnit', () => {
  it('should return correct base units', () => {
    expect(getBaseUnit(UnitType.KG)).toBe(UnitType.GM);
    expect(getBaseUnit(UnitType.GM)).toBe(UnitType.GM);
    expect(getBaseUnit(UnitType.LTR)).toBe(UnitType.ML);
    expect(getBaseUnit(UnitType.ML)).toBe(UnitType.ML);
    expect(getBaseUnit(UnitType.DOZEN)).toBe(UnitType.PC);
    expect(getBaseUnit(UnitType.PAIR)).toBe(UnitType.PC);
  });
});

// ═══════════════════════════════════════════════════════════════
// getNormalizedQuantity()
// ═══════════════════════════════════════════════════════════════

describe('getNormalizedQuantity', () => {
  it('should normalize weight to grams', () => {
    expect(getNormalizedQuantity(1, UnitType.KG)).toBe(1000);
    expect(getNormalizedQuantity(0.5, UnitType.KG)).toBe(500);
    expect(getNormalizedQuantity(500, UnitType.GM)).toBe(500);
  });

  it('should normalize volume to milliliters', () => {
    expect(getNormalizedQuantity(1, UnitType.LTR)).toBe(1000);
    expect(getNormalizedQuantity(500, UnitType.ML)).toBe(500);
  });

  it('should normalize count to pieces', () => {
    expect(getNormalizedQuantity(1, UnitType.DOZEN)).toBe(12);
    expect(getNormalizedQuantity(1, UnitType.PAIR)).toBe(2);
    expect(getNormalizedQuantity(6, UnitType.PC)).toBe(6);
  });
});

// ═══════════════════════════════════════════════════════════════
// formatUnitWithAutoConversion()
// ═══════════════════════════════════════════════════════════════

describe('formatUnitWithAutoConversion', () => {
  it('should auto-convert small kg to gm', () => {
    expect(formatUnitWithAutoConversion(0.5, UnitType.KG)).toBe('500 GM');
    expect(formatUnitWithAutoConversion(0.25, UnitType.KG)).toBe('250 GM');
    expect(formatUnitWithAutoConversion(0.1, UnitType.KG)).toBe('100 GM');
  });

  it('should auto-convert large gm to kg', () => {
    expect(formatUnitWithAutoConversion(1000, UnitType.GM)).toBe('1 KG');
    expect(formatUnitWithAutoConversion(1500, UnitType.GM)).toBe('1.5 KG');
    expect(formatUnitWithAutoConversion(2000, UnitType.GM)).toBe('2 KG');
  });

  it('should auto-convert small ltr to ml', () => {
    expect(formatUnitWithAutoConversion(0.5, UnitType.LTR)).toBe('500 ML');
    expect(formatUnitWithAutoConversion(0.25, UnitType.LTR)).toBe('250 ML');
  });

  it('should auto-convert large ml to ltr', () => {
    expect(formatUnitWithAutoConversion(1000, UnitType.ML)).toBe('1 Ltr');
    expect(formatUnitWithAutoConversion(1500, UnitType.ML)).toBe('1.5 Ltr');
  });

  it('should not convert when quantity is >= 1 for kg/ltr', () => {
    expect(formatUnitWithAutoConversion(1, UnitType.KG)).toBe('1 KG');
    expect(formatUnitWithAutoConversion(5, UnitType.KG)).toBe('5 KG');
    expect(formatUnitWithAutoConversion(2, UnitType.LTR)).toBe('2 Ltr');
  });

  it('should not convert count/packaging units', () => {
    expect(formatUnitWithAutoConversion(6, UnitType.PC)).toBe('6 Pcs');
    expect(formatUnitWithAutoConversion(1, UnitType.DOZEN)).toBe('1 Dozen');
    expect(formatUnitWithAutoConversion(1, UnitType.BOTTLE)).toBe('1 Bottle');
  });

  it('should handle null/undefined gracefully', () => {
    expect(formatUnitWithAutoConversion(null as any, UnitType.KG)).toBe('');
    expect(formatUnitWithAutoConversion(1, null as any)).toBe('');
  });
});

// ═══════════════════════════════════════════════════════════════
// compareQuantities()
// ═══════════════════════════════════════════════════════════════

describe('compareQuantities', () => {
  it('should compare same units', () => {
    expect(compareQuantities(1, UnitType.KG, 2, UnitType.KG)).toBe(-1);
    expect(compareQuantities(2, UnitType.KG, 1, UnitType.KG)).toBe(1);
    expect(compareQuantities(1, UnitType.KG, 1, UnitType.KG)).toBe(0);
  });

  it('should compare compatible units across sizes', () => {
    expect(compareQuantities(500, UnitType.GM, 1, UnitType.KG)).toBe(-1);
    expect(compareQuantities(1, UnitType.KG, 500, UnitType.GM)).toBe(1);
    expect(compareQuantities(1000, UnitType.GM, 1, UnitType.KG)).toBe(0);
    expect(compareQuantities(500, UnitType.ML, 1, UnitType.LTR)).toBe(-1);
  });

  it('should return null for incompatible units', () => {
    expect(compareQuantities(1, UnitType.KG, 1, UnitType.LTR)).toBeNull();
    expect(compareQuantities(1, UnitType.PC, 1, UnitType.KG)).toBeNull();
  });
});
