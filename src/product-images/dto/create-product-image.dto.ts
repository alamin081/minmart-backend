import { ApiPropertyOptional } from '@nestjs/swagger';

export class CreateProductImageDto {
  @ApiPropertyOptional({ description: 'Whether this is the primary product image', example: false })
  is_primary?: boolean;

  @ApiPropertyOptional({ description: 'Alt text for accessibility', example: 'Miniket Rice 1kg front view' })
  alt_text?: string;
}
