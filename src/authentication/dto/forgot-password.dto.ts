import { IsNotEmpty, IsEmail, IsMobilePhone, IsOptional, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * AUTH-3: `email` or `phone`. `email` keeps its rules and messages and is
 * still required when no phone is sent, so existing web requests behave
 * exactly as before. With a phone the reset link goes to the account's
 * e-mail, if it has one; the answer never says which.
 */
export class ForgotPasswordDto {
  @ApiPropertyOptional({ description: 'Email address associated with the account (required unless phone is sent)', example: 'alamin@example.com' })
  @ValidateIf((o: ForgotPasswordDto) => o.phone === undefined || o.email !== undefined)
  @IsNotEmpty({ message: 'Email is required' })
  @IsEmail({}, { message: 'Invalid email address' })
  email?: string;

  @ApiPropertyOptional({ description: 'Bangladeshi phone number of the account (alternative to email)', example: '01712345678' })
  @IsOptional()
  @IsMobilePhone('bn-BD', {}, { message: 'Must be a valid Bangladeshi phone number' })
  phone?: string;
}
