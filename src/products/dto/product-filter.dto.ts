import { IsOptional, IsString, IsNumber, IsIn, IsBoolean, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { QueryBoolean } from '../../common/dto/query-boolean';

export class ProductFilterDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search term for product name/description', example: 'rice' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by category ID', example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  category_id?: number;

  @ApiPropertyOptional({ description: 'Minimum price filter', example: 50, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  min_price?: number;

  @ApiPropertyOptional({ description: 'Maximum price filter', example: 500, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  max_price?: number;

  @ApiPropertyOptional({ description: 'Minimum rating filter (0-5)', example: 4, minimum: 0, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  min_rating?: number;

  @ApiPropertyOptional({ description: 'Filter by stock availability', example: 'true', enum: ['true', 'false', '1', '0'] })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  in_stock?: string;

  @ApiPropertyOptional({ description: 'Filter by featured status', example: 'true', enum: ['true', 'false', '1', '0'] })
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  is_featured?: string;

  /** Staff only (T0, ACR-005): ignored for every other caller. */
  @ApiPropertyOptional({ description: 'Filter by product status (staff only; ignored for other callers)', example: 'ACTIVE', enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: string;

  /** Comma-separated tags filter (e.g., "organic,new,sale") */
  @ApiPropertyOptional({ description: 'Comma-separated tags filter', example: 'organic,new' })
  @IsOptional()
  @IsString()
  tags?: string;

  /**
   * Staff only (T0, ACR-005): ignored for every other caller. Parsed
   * strictly, so "false" and "0" no longer switch the trash view on.
   */
  @ApiPropertyOptional({ description: 'Trash view: only soft-deleted products (staff only; ignored for other callers). Only "true" or "1" enable it.', example: true })
  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  include_deleted?: boolean;
}
