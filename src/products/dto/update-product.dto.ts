import { PartialType, OmitType } from '@nestjs/swagger';
import { IsOptional, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { CreateProductDto } from './create-product.dto';
import { UpsertVariantDto } from './upsert-variant.dto';

/**
 * UpdateProductDto — Partial version of CreateProductDto
 * with variants overridden to use UpsertVariantDto[] (supports id for updates).
 *
 * Variants are optional during update — if omitted, existing variants are untouched.
 * If provided, full sync is performed:
 *   - Variants with id → updated
 *   - Variants without id → created
 *   - DB variants missing from array → soft-deactivated or deleted
 */
export class UpdateProductDto extends PartialType(
  OmitType(CreateProductDto, ['variants'] as const),
) {
  @ApiPropertyOptional({ description: 'Variants to upsert (with id = update, without id = create)', type: () => UpsertVariantDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpsertVariantDto)
  variants?: UpsertVariantDto[];
}
