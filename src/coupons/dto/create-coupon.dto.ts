import {
  IsNotEmpty, IsString, IsNumber, IsOptional,
  IsBoolean, IsDateString, IsIn, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCouponDto {
  @ApiProperty({ description: 'Coupon code', example: 'SAVE10', maxLength: 50 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  code: string;

  @ApiPropertyOptional({ description: 'Coupon description', example: 'Get 10% off on orders above 500 BDT' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'Discount type', example: 'PERCENTAGE', enum: ['PERCENTAGE', 'FIXED'] })
  @IsNotEmpty()
  @IsIn(['PERCENTAGE', 'FIXED'])
  discount_type: string;

  @ApiProperty({ description: 'Discount value (percentage or fixed amount)', example: 10, minimum: 0 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  discount_value: number;

  @ApiPropertyOptional({ description: 'Minimum order amount to apply coupon', example: 500, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  min_order_amount?: number;

  @ApiPropertyOptional({ description: 'Maximum discount amount cap', example: 100, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  max_discount_amount?: number;

  @ApiPropertyOptional({ description: 'Total usage limit', example: 100, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  usage_limit?: number;

  @ApiPropertyOptional({ description: 'Max uses per user', example: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  per_user_limit?: number;

  @ApiProperty({ description: 'Coupon valid from date (ISO 8601)', example: '2026-07-01T00:00:00.000Z' })
  @IsNotEmpty()
  @IsDateString()
  valid_from: string;

  @ApiProperty({ description: 'Coupon valid until date (ISO 8601)', example: '2026-12-31T23:59:59.000Z' })
  @IsNotEmpty()
  @IsDateString()
  valid_until: string;

  @ApiPropertyOptional({ description: 'Whether coupon is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ description: 'Target user segment', example: 'student', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  target_segment?: string;
}
