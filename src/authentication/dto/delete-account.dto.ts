import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PASSWORD_MAX_BYTES } from '../../common/validators/password-policy';

/** AUTH-3 — DELETE /users/me. The current password confirms the deletion. */
export class DeleteAccountDto {
  @ApiProperty({ description: 'Current password', example: 'OldSecurePass123' })
  @IsNotEmpty({ message: 'Password is required' })
  @IsString()
  @MaxLength(PASSWORD_MAX_BYTES)
  password: string;
}
