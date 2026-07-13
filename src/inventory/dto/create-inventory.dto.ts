import { IsNotEmpty, IsNumber, IsOptional, Min, IsString, MaxLength, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Restock DTO — Add stock to a variant in a warehouse
 */
export class RestockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  warehouseId: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  supplierId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  batchNumber?: string;

  @IsOptional()
  @IsDateString()
  manufacturingDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  purchaseOrderRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Reserve DTO — Lock stock for an order
 */
export class ReserveStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number; // If omitted, reserves from any available warehouse

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Confirm DTO — Deduct reserved stock after order completion
 */
export class ConfirmStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Release DTO — Unlock reserved stock (order cancelled)
 */
export class ReleaseStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}
