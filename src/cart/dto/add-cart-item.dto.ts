import { IsNotEmpty, IsNumber, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class AddCartItemDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @IsNotEmpty({ message: 'variant_id is required — specify which variant to add' })
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity?: number = 1;
}
