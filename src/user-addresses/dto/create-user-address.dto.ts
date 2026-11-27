import {
  IsString,
  IsOptional,
  IsBoolean,
  IsNumber,
  IsNotEmpty,
  IsMobilePhone,
  MinLength,
  MaxLength,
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

export class CreateUserAddressDto {
  @ApiPropertyOptional({ description: 'Address label (e.g., Home, Office)', example: 'Home', maxLength: 50 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(50)
  label?: string;

  @ApiPropertyOptional({ description: 'Recipient full name', example: 'Md Alamin', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MinLength(2, { message: 'Recipient full name must be at least 2 characters' })
  @MaxLength(100)
  full_name?: string;

  @ApiPropertyOptional({ description: 'Recipient phone number', example: '01712345678', maxLength: 20 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  @MaxLength(20)
  phone?: string;

  @ApiProperty({ description: 'Address line 1', example: 'House 12, Road 5', maxLength: 255 })
  @Transform(trimString)
  @IsNotEmpty({ message: 'Address line 1 is required' })
  @IsString()
  @MinLength(5, { message: 'Address must be at least 5 characters' })
  @MaxLength(255)
  address_line1: string;

  @ApiPropertyOptional({ description: 'Address line 2', example: 'Block C, Mirpur-10', maxLength: 255 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(255)
  address_line2?: string;

  @ApiPropertyOptional({ description: 'City name', example: 'Dhaka', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ description: 'Area/neighborhood', example: 'Mirpur', maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  area?: string;

  @ApiPropertyOptional({ description: 'Postal/ZIP code', example: '1216', maxLength: 20 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(20)
  postal_code?: string;

  @ApiPropertyOptional({ description: 'Set as default address', example: true })
  @IsBoolean()
  @IsOptional()
  is_default?: boolean;

  // ─── New optional geo fields ─────────────────────────────────
  @ApiPropertyOptional({ description: 'Latitude', example: 23.8103 })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  latitude?: number;

  @ApiPropertyOptional({ description: 'Longitude', example: 90.4125 })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  longitude?: number;

  @ApiPropertyOptional({ description: 'Full formatted address from geocoding', example: 'Mirpur-10, Dhaka 1216, Bangladesh' })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  formatted_address?: string;

  @ApiPropertyOptional({ description: 'Administrative division', example: 'Dhaka' })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  division?: string;
}
