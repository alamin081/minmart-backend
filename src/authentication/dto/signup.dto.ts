import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsEmail,
  IsMobilePhone,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SignupDto {
  @ApiPropertyOptional({ description: 'Full name of the user', example: 'Md Alamin', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  full_name?: string;

  @ApiPropertyOptional({ description: 'Email address', example: 'alamin@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'Invalid email address' })
  email?: string;

  @ApiProperty({ description: 'Bangladeshi phone number', example: '01712345678' })
  @IsNotEmpty({ message: 'Phone number is required' })
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  phone: string;

  @ApiProperty({ description: 'Account password (min 6 chars)', example: 'SecurePass123', minLength: 6, maxLength: 50 })
  @IsNotEmpty({ message: 'Password is required' })
  @MinLength(6, { message: 'Password must be at least 6 characters' })
  @MaxLength(50)
  password: string;

  @ApiPropertyOptional({ description: 'Default address', example: 'Mirpur-10, Dhaka', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;
}
