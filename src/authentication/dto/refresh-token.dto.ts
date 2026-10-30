import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { cookieTransportEnabled } from '../auth-cookies';

export class RefreshTokenDto {
  @ApiPropertyOptional({
    description: 'JWT refresh token. Optional only when AUTH_COOKIE_TRANSPORT is on and the mm_rt cookie is sent instead.',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  // Flag off: required, exactly as before B3. Flag on: may be omitted
  // (the cookie carries it), but if present it must still be a string.
  @ValidateIf((o: RefreshTokenDto) => o.refresh_token !== undefined || !cookieTransportEnabled())
  @IsNotEmpty({ message: 'Refresh token is required' })
  @IsString()
  refresh_token?: string;
}
