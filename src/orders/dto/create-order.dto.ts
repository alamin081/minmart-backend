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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class OrderItemDto {
  @ApiProperty({ description: 'Product ID', example: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @ApiProperty({ description: 'Variant ID to order', example: 5 })
  @IsNotEmpty({ message: 'variant_id is required — specify which variant to order' })
  @Type(() => Number)
  @IsNumber()
  variant_id: number;

  @ApiProperty({ description: 'Quantity to order', example: 2, minimum: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity: number;
}

export class CreateOrderDto {
  @ApiProperty({ description: 'Order items (at least one required)', type: () => OrderItemDto, isArray: true })
  @IsNotEmpty()
  @IsArray()
  @ArrayMinSize(1, { message: 'Order must have at least one item' })
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @ApiProperty({ description: 'Shipping address', example: 'House 12, Road 5, Mirpur-10, Dhaka', maxLength: 500 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(500)
  shipping_address: string;

  @ApiProperty({ description: 'Shipping phone number', example: '01712345678', maxLength: 20 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(20)
  shipping_phone: string;

  @ApiPropertyOptional({ description: 'Shipping email', example: 'user@example.com', maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  shipping_email?: string;

  @ApiPropertyOptional({ description: 'Payment method', example: 'COD', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  payment_method?: string;

  @ApiPropertyOptional({ description: 'Coupon code to apply', example: 'SAVE10', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  coupon_code?: string;

  @ApiPropertyOptional({ description: 'Order notes', example: 'Please deliver before 5 PM', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
