import {
  IsString, IsOptional, IsBoolean, IsNumber, IsIn,
  IsObject, MaxLength, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CollectionRules } from '../interfaces/collection-rules.interface';

export class CreateCollectionDto {
  @ApiProperty({ description: 'Collection name', example: 'Summer Essentials', maxLength: 255 })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ description: 'URL-friendly slug', example: 'summer-essentials', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  slug?: string;

  @ApiPropertyOptional({ description: 'Collection description', example: 'Must-have products for summer' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'Collection type', example: 'manual', enum: ['manual', 'auto'] })
  @IsIn(['manual', 'auto'])
  type: 'manual' | 'auto';

  @ApiPropertyOptional({ description: 'Auto-collection filter rules (for type=auto)', example: { category_ids: [1, 2], min_price: 100 } })
  @IsOptional()
  @IsObject()
  rules?: CollectionRules;

  @ApiPropertyOptional({ description: 'Collection image URL', example: 'https://example.com/collection.jpg', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  image_url?: string;

  @ApiPropertyOptional({ description: 'Whether collection is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ description: 'Feature this collection', example: false })
  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @ApiPropertyOptional({ description: 'Display order on homepage', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  display_order?: number;
}
