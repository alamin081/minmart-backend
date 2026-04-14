import { IsNotEmpty, IsNumber, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateInventoryDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  store_id?: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  stock: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  low_stock_threshold?: number;
}
