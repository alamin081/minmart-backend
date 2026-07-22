import { IsNotEmpty, IsNumber, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AddCartItemDto {
  @ApiProperty({ description: 'Product ID', example: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @ApiProperty({ description: 'Variant ID to add to cart', example: 5 })
  @IsNotEmpty({ message: 'variant_id is required — specify which variant to add' })
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @ApiPropertyOptional({ description: 'Quantity (defaults to 1)', example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity?: number = 1;
}
