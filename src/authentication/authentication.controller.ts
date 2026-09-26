import { Body, Controller, Post, HttpCode, HttpStatus, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticationService } from './authentication.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Auth')
@Controller('auth')
export class AuthenticationController {
  constructor(private readonly authService: AuthenticationService) {}

  @Public()
  @Post('signup')
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiStandardErrors()
  async signup(@Body() dto: SignupDto, @Req() req: Request) {
    const deviceInfo = this.parseUserAgent(req.headers['user-agent']);
    const ip = this.getClientIp(req);
    return this.authService.signup(dto, deviceInfo, ip);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with phone and password' })
  @ApiStandardErrors()
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const deviceInfo = this.parseUserAgent(req.headers['user-agent']);
    const ip = this.getClientIp(req);
    return this.authService.login(dto, deviceInfo, ip);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using refresh token' })
  @ApiStandardErrors()
  async refreshTokens(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshTokens(dto);
  }

  @ApiBearerAuth('access-token')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout and invalidate session' })
  @ApiStandardErrors()
  async logout(@CurrentUser() user: any) {
    return this.authService.logout(user.sub, user.jti, user.sid, user.exp);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a password reset email' })
  @ApiStandardErrors()
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password using email token' })
  @ApiStandardErrors()
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  // ─── Helpers ──────────────────────────────────────────────────

  /** Extract a readable device string from User-Agent */
  private parseUserAgent(ua?: string): string {
    if (!ua) return 'Unknown Device';
    // Simple parser — extract browser + OS
    const browser = ua.match(/(Chrome|Firefox|Safari|Edge|Opera|MSIE|Trident)[\/\s](\d+)/i);
    const os = ua.match(/(Windows NT|Mac OS X|Linux|Android|iOS)[\s\/]?([0-9._]*)/i);
    const browserName = browser ? `${browser[1]} ${browser[2]}` : 'Unknown Browser';
    const osName = os ? `${os[1]} ${os[2]}`.trim() : 'Unknown OS';
    return `${browserName} on ${osName}`;
  }

  /** Get client IP, supporting proxies */
  private getClientIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
    if (Array.isArray(forwarded)) return forwarded[0];
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
