import { IsNotEmpty, IsNumber, IsOptional, Min, IsString, MaxLength, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Restock DTO — Add stock to a variant in a warehouse
 */
export class RestockDto {
  @ApiProperty({ description: 'Variant ID to restock', example: 5 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @ApiProperty({ description: 'Warehouse ID', example: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  warehouseId: number;

  @ApiProperty({ description: 'Quantity to add', example: 100, minimum: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ description: 'Supplier ID', example: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  supplierId?: number;

  @ApiPropertyOptional({ description: 'Batch number', example: 'BATCH-2026-001', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  batchNumber?: string;

  @ApiPropertyOptional({ description: 'Manufacturing date (ISO 8601)', example: '2026-06-01' })
  @IsOptional()
  @IsDateString()
  manufacturingDate?: string;

  @ApiPropertyOptional({ description: 'Expiry date (ISO 8601)', example: '2027-06-01' })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @ApiPropertyOptional({ description: 'Purchase order reference', example: 'PO-2026-042', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  purchaseOrderRef?: string;

  @ApiPropertyOptional({ description: 'Additional notes', example: 'Received in good condition', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ description: 'Reference type for tracking', example: 'purchase_order' })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: 'Reference entity ID', example: 42 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Reserve DTO — Lock stock for an order
 */
export class ReserveStockDto {
  @ApiProperty({ description: 'Variant ID to reserve', example: 5 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @ApiProperty({ description: 'Quantity to reserve', example: 2, minimum: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ description: 'Warehouse ID (omit to reserve from any)', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number; // If omitted, reserves from any available warehouse

  @ApiPropertyOptional({ description: 'Reference type', example: 'order' })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: 'Reference entity ID', example: 101 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Confirm DTO — Deduct reserved stock after order completion
 */
export class ConfirmStockDto {
  @ApiProperty({ description: 'Variant ID to confirm', example: 5 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @ApiProperty({ description: 'Quantity to confirm', example: 2, minimum: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ description: 'Warehouse ID', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number;

  @ApiPropertyOptional({ description: 'Reference type', example: 'order' })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: 'Reference entity ID', example: 101 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}

/**
 * Release DTO — Unlock reserved stock (order cancelled)
 */
export class ReleaseStockDto {
  @ApiProperty({ description: 'Variant ID to release', example: 5 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  variantId: number;

  @ApiProperty({ description: 'Quantity to release', example: 2, minimum: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ description: 'Warehouse ID', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number;

  @ApiPropertyOptional({ description: 'Reference type', example: 'order' })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: 'Reference entity ID', example: 101 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  referenceId?: number;
}
