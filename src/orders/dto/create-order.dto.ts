import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  Min,
  MaxLength,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class OrderItemDto {
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @IsNotEmpty({ message: 'variant_id is required — specify which variant to order' })
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;
}

export class CreateOrderDto {
  @IsNotEmpty()
  @IsArray()
  @ArrayMinSize(1, { message: 'Order must have at least one item' })
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @IsNotEmpty()
  @IsString()
  @MaxLength(500)
  shipping_address: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(20)
  shipping_phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  shipping_email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  payment_method?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  coupon_code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
