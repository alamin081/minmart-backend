import { IsOptional, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { CreateVariantDto } from './create-variant.dto';

/**
 * UpsertVariantDto — Used inside UpdateProductDto.variants[]
 *
 * - If `id` is present → update existing variant in-place
 * - If `id` is absent  → create a new variant for the product
 *
 * Variants present in DB but missing from the request array
 * will be soft-deactivated (if they have order/inventory history)
 * or hard-deleted (if safe).
 */
export class UpsertVariantDto extends CreateVariantDto {
  @ApiPropertyOptional({ description: 'Variant ID (include to update, omit to create new)', example: 42 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Variant id must be an integer' })
  id?: number;
}
