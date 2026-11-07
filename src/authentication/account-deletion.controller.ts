import { Body, Controller, Delete, HttpCode, HttpStatus, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { RATE_LIMITS, throttle, userOrIpTracker } from '../config/rate-limits';
import { AuthenticationService } from './authentication.service';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { clearAuthCookies, cookieSettings } from './auth-cookies';
import { isMobilePlatform, resolveClientContext } from './client-platform';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { ApiStandardErrors } from '../common/swagger';
import { resolveClientIp } from '../common/http/client-ip';

/** Per user, never per IP: password guesses on one account. config/rate-limits.ts. */
const DELETE_ACCOUNT_THROTTLE = { default: throttle(RATE_LIMITS.deleteAccount, userOrIpTracker) };

/**
 * AUTH-3 — DELETE /users/me. Lives in AuthenticationModule (not
 * UsersModule) because it needs the password check, the access-token
 * blacklist and the auth cookies; UsersModule cannot import this module
 * without a cycle. The anonymisation itself is UsersService.anonymizeAccount.
 */
@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller('users')
export class AccountDeletionController {
  constructor(private readonly authService: AuthenticationService) {}

  @Delete('me')
  @Throttle(DELETE_ACCOUNT_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete my account (customers only); needs the current password. Personal data is removed, orders and payments are kept without it; every session ends',
  })
  @ApiStandardErrors()
  async deleteMe(
    @CurrentUser() user: JwtPayload,
    @Body() dto: DeleteAccountDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.deleteOwnAccount(user.sub, user.jti, user.exp, dto, resolveClientIp(req));
    // Web: drop mm_rt/mm_csrf as logout does. Mobile never had cookies.
    const cookies = cookieSettings();
    if (cookies.enabled && !isMobilePlatform(resolveClientContext(req).platform)) clearAuthCookies(res, cookies);
    return result;
  }
}
