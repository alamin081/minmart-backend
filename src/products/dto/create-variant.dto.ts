import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsEnum,
  MaxLength,
  Min,
  IsArray,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';
import { UnitType } from '../../common/enums/unit-type.enum';
import { IsValidComparePrice } from '../validators/compare-price.validator';
import { IsIntegerForUnit } from '../validators/integer-quantity.validator';

export class CreateVariantDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  name: string; // e.g., "1 KG", "5 KG", "25 KG"

  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  sku: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cost_price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  weight?: number;

  // ─── NEW: Unit System Fields ───────────────────────────────────

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Quantity must be a valid number' })
  @Min(0.001, { message: 'Quantity must be greater than 0' })
  @IsIntegerForUnit({ message: 'Quantity must be a whole number for this unit type' })
  quantity?: number;

  @IsOptional()
  @IsEnum(UnitType, { message: 'Invalid unit type. Allowed: kg, gm, mg, ltr, ml, pc, dozen, pair, pack, box, bag, tray, carton, bottle, can, jar, tub, sachet, pouch, strip, bunch, bundle, set' })
  unit?: UnitType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Compare at price must be a valid number' })
  @Min(0, { message: 'Compare at price cannot be negative' })
  @IsValidComparePrice({ message: 'Compare at price must be greater than or equal to selling price' })
  compare_at_price?: number;

  // ───────────────────────────────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  attribute_value_ids?: number[];
}
