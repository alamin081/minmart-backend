import { IsInt, IsString, IsOptional, IsIn } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * DTO for adding a related product (cross-sell / upsell).
 */
export class AddRelatedProductDto {
  @ApiProperty({ description: 'ID of the product to relate', example: 42 })
  @IsInt()
  related_id: number;

  @ApiProperty({
    description: 'Type of relationship',
    enum: ['RELATED', 'UPSELL', 'CROSS_SELL'],
    example: 'RELATED',
  })
  @IsString()
  @IsIn(['RELATED', 'UPSELL', 'CROSS_SELL'])
  relation_type: string;

  @ApiPropertyOptional({ description: 'Sort order (lower = first)', example: 0 })
  @IsOptional()
  @IsInt()
  sort_order?: number;
}
