import { IsNotEmpty, IsNumber, IsOptional, Min, IsString, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Restock DTO — Add stock to a variant in a warehouse
 */
export class RestockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  warehouse_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsString()
  reference_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  reference_id?: number;
}

/**
 * Reserve DTO — Lock stock for an order
 */
export class ReserveStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouse_id?: number; // If omitted, reserves from any available warehouse

  @IsOptional()
  @IsString()
  reference_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  reference_id?: number;
}

/**
 * Confirm DTO — Deduct reserved stock after order completion
 */
export class ConfirmStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouse_id?: number;

  @IsOptional()
  @IsString()
  reference_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  reference_id?: number;
}

/**
 * Release DTO — Unlock reserved stock (order cancelled)
 */
export class ReleaseStockDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouse_id?: number;

  @IsOptional()
  @IsString()
  reference_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  reference_id?: number;
}

/**
 * Legacy create inventory DTO — backward compat
 */
export class CreateInventoryDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  store_id?: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  stock: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  low_stock_threshold?: number;
}
