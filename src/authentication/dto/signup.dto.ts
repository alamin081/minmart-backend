import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsEmail,
  IsMobilePhone,
  MinLength,
  MaxLength,
} from 'class-validator';

export class SignupDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  full_name?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Invalid email address' })
  email?: string;

  @IsNotEmpty({ message: 'Phone number is required' })
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  phone: string;

  @IsNotEmpty({ message: 'Password is required' })
  @MinLength(6, { message: 'Password must be at least 6 characters' })
  @MaxLength(50)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;
}
