import { IsArray, IsNumber, ArrayMinSize, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class AddCollectionProductsDto {
  @IsArray()
  @ArrayMinSize(1)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  product_ids: number[];
}

export class ReorderCollectionProductsDto {
  @IsArray()
  @ArrayMinSize(1)
  items: { product_id: number; display_order: number }[];
}
