import {
  IsOptional, IsBoolean, IsNumber, IsObject,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * DTO for creating or updating a product's display configuration.
 * Partial — any field omitted stays at its current/template value.
 */
export class UpsertDisplayConfigDto {
  @ApiPropertyOptional({ description: 'Set true for a fully custom layout (ignores template)' })
  @IsOptional()
  @IsBoolean()
  is_custom?: boolean;

  @ApiPropertyOptional({ description: 'Template ID to inherit from (null = auto-resolve by product_type)' })
  @IsOptional()
  @IsNumber()
  template_id?: number | null;

  @ApiPropertyOptional({
    description: 'Map of field_key → boolean visibility',
    example: { brand: true, ingredients: false, fragrance: true },
  })
  @IsOptional()
  @IsObject()
  visible_fields?: Record<string, boolean>;

  @ApiPropertyOptional({
    description: 'Layout config with sections array',
    example: { sections: [{ key: 'highlights', type: 'FIELD_LIST', title: 'Highlights', order: 0, fields: ['brand'] }] },
  })
  @IsOptional()
  @IsObject()
  layout_config?: Record<string, any>;

  @ApiPropertyOptional({
    description: 'Card display config',
    example: { show: ['image', 'name', 'price'] },
  })
  @IsOptional()
  @IsObject()
  card_config?: Record<string, any>;
}
