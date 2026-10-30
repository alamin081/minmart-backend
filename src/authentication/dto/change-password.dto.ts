import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsAcceptablePassword, PASSWORD_MAX_BYTES } from '../../common/validators/password-policy';

/** B5 — POST /auth/change-password (05 §2.4). B7b-1: the new password uses the signup policy. */
export class ChangePasswordDto {
  @ApiProperty({ description: 'Current password', example: 'OldSecurePass123' })
  @IsNotEmpty({ message: 'Current password is required' })
  @IsString()
  // B7b-1: up to 72 so a password chosen under the new policy can still be changed.
  @MaxLength(PASSWORD_MAX_BYTES)
  current_password: string;

  @ApiProperty({ description: 'New password (8–72 chars, not a common password)', example: 'Kh4la-Rice-Dhaka', minLength: 8, maxLength: PASSWORD_MAX_BYTES })
  @IsNotEmpty({ message: 'New password is required' })
  @IsString()
  @IsAcceptablePassword()
  new_password: string;
}
