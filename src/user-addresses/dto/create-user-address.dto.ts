import {
  IsString, IsOptional, IsBoolean, IsNumber,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateUserAddressDto {
  @ApiPropertyOptional({ description: 'Address label (e.g., Home, Office)', example: 'Home' })
  @IsString()
  @IsOptional()
  label?: string;

  @ApiPropertyOptional({ description: 'Recipient full name', example: 'Md Alamin' })
  @IsString()
  @IsOptional()
  full_name?: string;

  @ApiPropertyOptional({ description: 'Recipient phone number', example: '01712345678' })
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiProperty({ description: 'Address line 1', example: 'House 12, Road 5' })
  @IsString()
  address_line1: string;

  @ApiPropertyOptional({ description: 'Address line 2', example: 'Block C, Mirpur-10' })
  @IsString()
  @IsOptional()
  address_line2?: string;

  @ApiPropertyOptional({ description: 'City name', example: 'Dhaka' })
  @IsString()
  @IsOptional()
  city?: string;

  @ApiPropertyOptional({ description: 'Area/neighborhood', example: 'Mirpur' })
  @IsString()
  @IsOptional()
  area?: string;

  @ApiPropertyOptional({ description: 'Postal/ZIP code', example: '1216' })
  @IsString()
  @IsOptional()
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
  @IsString()
  @IsOptional()
  formatted_address?: string;

  @ApiPropertyOptional({ description: 'Administrative division', example: 'Dhaka' })
  @IsString()
  @IsOptional()
  division?: string;
}
