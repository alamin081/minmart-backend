import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateVariantDto } from '../dto/create-variant.dto';
import { UnitType } from '../../common/enums/unit-type.enum';

/**
 * Helper: create a DTO instance with validation
 */
function createDto(data: Partial<CreateVariantDto>): CreateVariantDto {
  return plainToInstance(CreateVariantDto, {
    name: 'Test Variant',
    sku: 'TEST-001',
    price: 100,
    ...data,
  });
}

async function getErrors(data: Partial<CreateVariantDto>) {
  const dto = createDto(data);
  return validate(dto);
}

// ═══════════════════════════════════════════════════════════════
// Basic DTO Validation
// ═══════════════════════════════════════════════════════════════

describe('CreateVariantDto', () => {
  it('should pass with valid basic fields', async () => {
    const errors = await getErrors({
      name: '1 KG',
      sku: 'RICE-1KG',
      price: 50,
    });
    expect(errors.length).toBe(0);
  });

  it('should pass with quantity and unit', async () => {
    const errors = await getErrors({
      quantity: 1,
      unit: UnitType.KG,
    });
    expect(errors.length).toBe(0);
  });

  it('should pass with all unit system fields', async () => {
    const errors = await getErrors({
      quantity: 500,
      unit: UnitType.ML,
      compare_at_price: 150,
      price: 120,
    });
    expect(errors.length).toBe(0);
  });

  // ─── Unit Validation ─────────────────────────────────────────

  it('should fail with invalid unit value', async () => {
    const errors = await getErrors({
      unit: 'gallon' as any,
    });
    const unitErrors = errors.filter(e => e.property === 'unit');
    expect(unitErrors.length).toBeGreaterThan(0);
  });

  it('should pass without unit (optional)', async () => {
    const errors = await getErrors({
      quantity: 1,
      // unit not provided
    });
    expect(errors.length).toBe(0);
  });

  // ─── Quantity Validation ──────────────────────────────────────

  it('should fail with quantity = 0', async () => {
    const errors = await getErrors({
      quantity: 0,
      unit: UnitType.KG,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should fail with negative quantity', async () => {
    const errors = await getErrors({
      quantity: -1,
      unit: UnitType.KG,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should accept decimal quantity for weight units (0.5 kg)', async () => {
    const errors = await getErrors({
      quantity: 0.5,
      unit: UnitType.KG,
    });
    expect(errors.length).toBe(0);
  });

  it('should accept decimal quantity for volume units (1.5 ltr)', async () => {
    const errors = await getErrors({
      quantity: 1.5,
      unit: UnitType.LTR,
    });
    expect(errors.length).toBe(0);
  });

  it('should reject decimal quantity for piece unit', async () => {
    const errors = await getErrors({
      quantity: 0.5,
      unit: UnitType.PC,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should reject decimal quantity for dozen unit', async () => {
    const errors = await getErrors({
      quantity: 1.5,
      unit: UnitType.DOZEN,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should reject decimal quantity for box unit', async () => {
    const errors = await getErrors({
      quantity: 2.5,
      unit: UnitType.BOX,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should reject decimal quantity for bottle unit', async () => {
    const errors = await getErrors({
      quantity: 1.5,
      unit: UnitType.BOTTLE,
    });
    const qtyErrors = errors.filter(e => e.property === 'quantity');
    expect(qtyErrors.length).toBeGreaterThan(0);
  });

  it('should accept integer quantity for piece unit', async () => {
    const errors = await getErrors({
      quantity: 6,
      unit: UnitType.PC,
    });
    expect(errors.length).toBe(0);
  });

  // ─── Compare At Price Validation ──────────────────────────────

  it('should pass when compare_at_price > price', async () => {
    const errors = await getErrors({
      price: 100,
      compare_at_price: 150,
    });
    expect(errors.length).toBe(0);
  });

  it('should pass when compare_at_price = price', async () => {
    const errors = await getErrors({
      price: 100,
      compare_at_price: 100,
    });
    expect(errors.length).toBe(0);
  });

  it('should fail when compare_at_price < price', async () => {
    const errors = await getErrors({
      price: 100,
      compare_at_price: 50,
    });
    const capErrors = errors.filter(e => e.property === 'compare_at_price');
    expect(capErrors.length).toBeGreaterThan(0);
  });

  it('should pass when compare_at_price is not provided', async () => {
    const errors = await getErrors({
      price: 100,
    });
    expect(errors.length).toBe(0);
  });

  it('should fail when compare_at_price is negative', async () => {
    const errors = await getErrors({
      price: 100,
      compare_at_price: -10,
    });
    const capErrors = errors.filter(e => e.property === 'compare_at_price');
    expect(capErrors.length).toBeGreaterThan(0);
  });

  // ─── Edge Cases ───────────────────────────────────────────────

  it('should handle all valid unit types', async () => {
    const unitTypes = Object.values(UnitType);
    for (const unit of unitTypes) {
      const errors = await getErrors({
        quantity: 1,
        unit,
      });
      expect(errors.length).toBe(0);
    }
  });
});
