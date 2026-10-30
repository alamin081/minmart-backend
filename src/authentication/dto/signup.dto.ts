import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsEmail,
  IsMobilePhone,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsAcceptablePassword, PASSWORD_MAX_BYTES } from '../../common/validators/password-policy';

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

  // B7b-1: 8–72 bytes, not a common password (password-policy.ts).
  @ApiProperty({ description: 'Account password (8–72 chars, not a common password)', example: 'Kh4la-Rice-Dhaka', minLength: 8, maxLength: PASSWORD_MAX_BYTES })
  @IsNotEmpty({ message: 'Password is required' })
  @IsString()
  @IsAcceptablePassword()
  password: string;

  @ApiPropertyOptional({ description: 'Default address', example: 'Mirpur-10, Dhaka', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;
}
