import { IsNotEmpty, IsMobilePhone, MinLength } from 'class-validator';

export class LoginDto {
  @IsNotEmpty({ message: 'Phone number is required' })
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  phone: string;

  @IsNotEmpty({ message: 'Password is required' })
  @MinLength(6, { message: 'Password must be at least 6 characters' })
  password: string;
}