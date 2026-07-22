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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UnitType } from '../../common/enums/unit-type.enum';
import { IsValidComparePrice } from '../validators/compare-price.validator';
import { IsIntegerForUnit } from '../validators/integer-quantity.validator';

export class CreateVariantDto {
  @ApiProperty({ description: 'Variant display name', example: '1 KG', maxLength: 100 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  name: string; // e.g., "1 KG", "5 KG", "25 KG"

  @ApiProperty({ description: 'Stock Keeping Unit code', example: 'RICE-MINI-1KG', maxLength: 100 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  sku: string;

  @ApiProperty({ description: 'Selling price', example: 250.00, minimum: 0 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;

  @ApiPropertyOptional({ description: 'Cost price for profit tracking', example: 200.00, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cost_price?: number;

  @ApiPropertyOptional({ description: 'Weight in kg', example: 1.0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  weight?: number;

  // ─── NEW: Unit System Fields ───────────────────────────────────

  @ApiPropertyOptional({ description: 'Quantity in the specified unit', example: 1.0, minimum: 0.001 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Quantity must be a valid number' })
  @Min(0.001, { message: 'Quantity must be greater than 0' })
  @IsIntegerForUnit({ message: 'Quantity must be a whole number for this unit type' })
  quantity?: number;

  @ApiPropertyOptional({ description: 'Unit of measurement', example: 'kg', enum: UnitType })
  @IsOptional()
  @IsEnum(UnitType, { message: 'Invalid unit type. Allowed: kg, gm, mg, ltr, ml, pc, dozen, pair, pack, box, bag, tray, carton, bottle, can, jar, tub, sachet, pouch, strip, bunch, bundle, set' })
  unit?: UnitType;

  @ApiPropertyOptional({ description: 'Original price before discount (must be >= price)', example: 300.00, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Compare at price must be a valid number' })
  @Min(0, { message: 'Compare at price cannot be negative' })
  @IsValidComparePrice({ message: 'Compare at price must be greater than or equal to selling price' })
  compare_at_price?: number;

  // ───────────────────────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Barcode (EAN/UPC)', example: '8901234567890', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string;



  @ApiPropertyOptional({ description: 'Whether the variant is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ description: 'Attribute value IDs for this variant', example: [1, 3], type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  attribute_value_ids?: number[];
}
