import { IsArray, IsNumber, ArrayMinSize, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class AddCollectionProductsDto {
  @ApiProperty({ description: 'Product IDs to add to the collection', example: [1, 5, 12], type: [Number] })
  @IsArray()
  @ArrayMinSize(1)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  product_ids: number[];
}

export class ReorderCollectionProductsDto {
  @ApiProperty({
    description: 'Product order items with product_id and display_order',
    example: [{ product_id: 1, display_order: 0 }, { product_id: 5, display_order: 1 }],
  })
  @IsArray()
  @ArrayMinSize(1)
  items: { product_id: number; display_order: number }[];
}
