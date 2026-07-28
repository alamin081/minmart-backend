import {
  IsString, IsNotEmpty, IsObject, IsOptional, IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * DTO for creating a new product type template.
 */
export class CreateTemplateDto {
  @ApiProperty({ example: 'Pet Supplies' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ description: 'Canonical product_type key (unique)', example: 'pets' })
  @IsString()
  @IsNotEmpty()
  product_type: string;

  @ApiProperty({
    description: 'Map of field_key → boolean visibility',
    example: { brand: true, ingredients: true, description: true },
  })
  @IsObject()
  visible_fields: Record<string, boolean>;

  @ApiProperty({
    description: 'Layout config with sections array',
  })
  @IsObject()
  layout_config: Record<string, any>;

  @ApiProperty({
    description: 'Card display config',
    example: { show: ['image', 'name', 'price', 'discount_badge'] },
  })
  @IsObject()
  card_config: Record<string, any>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
