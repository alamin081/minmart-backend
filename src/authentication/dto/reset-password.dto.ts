import { IsNotEmpty, IsString, IsEmail } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsAcceptablePassword, PASSWORD_MAX_BYTES } from '../../common/validators/password-policy';

export class ResetPasswordDto {
  @ApiProperty({ description: 'Email address associated with the account', example: 'alamin@example.com' })
  @IsNotEmpty({ message: 'Email is required' })
  @IsEmail({}, { message: 'Invalid email format' })
  email: string;

  @ApiProperty({ description: 'Password reset token received via email', example: 'abc123def456' })
  @IsNotEmpty({ message: 'Reset token is required' })
  @IsString()
  token: string;

  // B7b-1: 8–72 bytes, not a common password (password-policy.ts).
  @ApiProperty({ description: 'New password (8–72 chars, not a common password)', example: 'Kh4la-Rice-Dhaka', minLength: 8, maxLength: PASSWORD_MAX_BYTES })
  @IsNotEmpty({ message: 'New password is required' })
  @IsString()
  @IsAcceptablePassword()
  new_password: string;
}
