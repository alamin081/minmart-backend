import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  IsInt,
  IsEmail,
  IsMobilePhone,
  Min,
  MinLength,
  MaxLength,
  ArrayMinSize,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOptionalString = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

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

  @ApiPropertyOptional({
    description: 'Saved UserAddress ID belonging to the authenticated customer',
    example: 12,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  address_id?: number;

  @ApiPropertyOptional({ description: 'Recipient full name', example: 'Md Alamin', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MinLength(2, { message: 'Recipient name must be at least 2 characters' })
  @MaxLength(100)
  shipping_name?: string;

  @ApiPropertyOptional({
    description: 'Delivery address (required when address_id is not provided)',
    example: 'House 12, Road 5, Mirpur-10, Dhaka',
    maxLength: 500,
  })
  @ValidateIf((o: CreateOrderDto) => o.address_id === undefined || o.address_id === null)
  @Transform(trimString)
  @IsNotEmpty({ message: 'Delivery address is required' })
  @IsString()
  @MinLength(5, { message: 'Delivery address must be at least 5 characters' })
  @MaxLength(500)
  shipping_address?: string;

  @ApiPropertyOptional({ description: 'Delivery area / neighborhood', example: 'Mirpur-10', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  shipping_area?: string;

  @ApiPropertyOptional({ description: 'Delivery city', example: 'Dhaka', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  shipping_city?: string;

  @ApiPropertyOptional({
    description: 'Shipping phone number (required when address_id is not provided or saved address has no phone)',
    example: '01712345678',
    maxLength: 20,
  })
  @ValidateIf(
    (o: CreateOrderDto) =>
      o.address_id === undefined ||
      o.address_id === null ||
      (o.shipping_phone !== undefined && o.shipping_phone !== ''),
  )
  @Transform(trimString)
  @IsNotEmpty({ message: 'Contact phone number is required' })
  @IsString()
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  @MaxLength(20)
  shipping_phone?: string;

  @ApiPropertyOptional({ description: 'Shipping email', example: 'user@example.com', maxLength: 150 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsEmail({}, { message: 'Must be a valid email address' })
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
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}
