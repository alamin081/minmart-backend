import { Body, Controller, Get, Post, HttpCode, HttpStatus, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Request, Response } from 'express';
import {
  CookieSettings,
  clearAuthCookies,
  cookieSettings,
  issueAuthCookies,
  resolveRefreshTransport,
} from './auth-cookies';
import { CookieCredential } from '../common/guards/csrf.guard';
import { AllowWhilePasswordChangeRequired } from '../common/guards/must-change-password.guard';
import { resolveClientIp } from '../common/http/client-ip';
import { RefreshSessionThrottleGuard } from './refresh-session-throttle.guard';
import { AuthenticationService } from './authentication.service';
import { LoginRateLimitedException } from './login-attempts.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiStandardErrors } from '../common/swagger';

/**
 * Per-route rate limits for the credential endpoints.
 *
 * The global ThrottlerGuard allows 100 requests a minute per IP
 * (app.module.ts), which is a sane default for reading a product list
 * and far too generous for guessing a password. These override it.
 *
 * ThrottlerGuard keys on the client IP, so this is IP-scoped only.
 * Per-phone counters and progressive delay are B7 — until then an
 * attacker with many source addresses is slowed but not stopped, and
 * these limits are deliberately above what a human ever reaches so
 * that a shared NAT does not lock out a whole office.
 *
 * `ttl` is milliseconds.
 */
const MINUTE = 60_000;

/** Password guessing: 10 attempts a minute from one address. */
const LOGIN_THROTTLE = { default: { limit: 10, ttl: MINUTE } };

/** Token endpoint. Higher, because many tabs may refresh at once. */
const REFRESH_THROTTLE = { default: { limit: 30, ttl: MINUTE } };

/** Reset flows also send email, so they are the tightest. */
const RESET_THROTTLE = { default: { limit: 5, ttl: 15 * MINUTE } };

/** Account creation. */
const SIGNUP_THROTTLE = { default: { limit: 5, ttl: 15 * MINUTE } };

@ApiTags('Auth')
@Controller('auth')
export class AuthenticationController {
  constructor(private readonly authService: AuthenticationService) {}

  @Public()
  @Throttle(SIGNUP_THROTTLE)
  @Post('signup')
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiStandardErrors()
  async signup(@Body() dto: SignupDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const deviceInfo = this.parseUserAgent(req.headers['user-agent']);
    const ip = this.getClientIp(req);
    return this.withSessionCookies(res, await this.authService.signup(dto, deviceInfo, ip));
  }

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with phone and password' })
  @ApiStandardErrors()
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const deviceInfo = this.parseUserAgent(req.headers['user-agent']);
    const ip = this.getClientIp(req);
    try {
      return this.withSessionCookies(res, await this.authService.login(dto, deviceInfo, ip));
    } catch (err) {
      // B7: a parallel attempt from the same (phone, IP) — say when to retry.
      if (err instanceof LoginRateLimitedException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
  }

  @Public()
  @CookieCredential()
  @Throttle(REFRESH_THROTTLE)
  @UseGuards(RefreshSessionThrottleGuard)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using refresh token (body, or the mm_rt cookie when AUTH_COOKIE_TRANSPORT is on)' })
  @ApiStandardErrors()
  async refreshTokens(@Body() dto: RefreshTokenDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = cookieSettings();
    if (!cookies.enabled) {
      // Flag off: the DTO requires refresh_token exactly as before B3.
      return this.authService.refreshTokens({ refresh_token: dto.refresh_token ?? '' });
    }

    // CsrfGuard has already checked X-CSRF-Token when the cookie alone is the credential.
    const transport = resolveRefreshTransport(req, dto.refresh_token, cookies);
    try {
      const result = await this.authService.refreshTokens({ refresh_token: transport.token });
      // rotated:false (grace window) issues no tokens, so no cookie is set either.
      if (!('refresh_token' in result)) return result;
      issueAuthCookies(res, result.refresh_token, cookies);
      return transport.kind === 'cookie' ? this.withoutRefreshToken(result) : this.bodyForWeb(result, cookies);
    } catch (err) {
      // The session behind the cookie is gone (revoked, reused, expired):
      // drop the cookie so the browser stops presenting it.
      if (err instanceof UnauthorizedException) clearAuthCookies(res, cookies);
      throw err;
    }
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout and invalidate session' })
  @ApiStandardErrors()
  async logout(@CurrentUser() user: any, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.logout(user.sub, user.jti, user.sid, user.exp);
    // Only after the session is really revoked — a failed logout must not look successful.
    const cookies = cookieSettings();
    if (cookies.enabled) clearAuthCookies(res, cookies);
    return result;
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign out of every device (revokes all sessions)' })
  @ApiStandardErrors()
  async logoutAll(@CurrentUser() user: JwtPayload, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.logoutAll(user.sub, user.jti, user.exp);
    // Only after the revocation succeeded, as for logout.
    const cookies = cookieSettings();
    if (cookies.enabled) clearAuthCookies(res, cookies);
    return result;
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Throttle(RESET_THROTTLE)
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change password; signs out every other device and re-issues this one' })
  @ApiStandardErrors()
  async changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(
      user.sub,
      user.jti,
      user.exp,
      dto,
      this.parseUserAgent(req.headers['user-agent']),
      this.getClientIp(req),
    );
    // The new session for this device: same transport rules as login.
    return this.withSessionCookies(res, result);
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in user (identity fields only; role read from the database)' })
  @ApiStandardErrors()
  async me(@CurrentUser('sub') userId: number) {
    return this.authService.me(userId);
  }

  @Public()
  @Throttle(RESET_THROTTLE)
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a password reset email' })
  @ApiStandardErrors()
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Throttle(RESET_THROTTLE)
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password using email token' })
  @ApiStandardErrors()
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  // ─── Helpers ──────────────────────────────────────────────────

  /**
   * Login/signup: with the cookie transport on, also set mm_rt + mm_csrf.
   * The body keeps refresh_token until the cutover so the current web
   * client (body transport, B6 not yet shipped) keeps working.
   */
  private withSessionCookies<T extends { refresh_token: string }>(res: Response, result: T) {
    const cookies = cookieSettings();
    if (!cookies.enabled) return result;
    issueAuthCookies(res, result.refresh_token, cookies);
    return this.bodyForWeb(result, cookies);
  }

  /** After the cutover a web response never carries the refresh token. */
  private bodyForWeb<T extends { refresh_token: string }>(result: T, cookies: CookieSettings) {
    return cookies.cutoverPassed ? this.withoutRefreshToken(result) : result;
  }

  private withoutRefreshToken<T extends { refresh_token: string }>(result: T): Omit<T, 'refresh_token'> {
    const { refresh_token: _omitted, ...rest } = result;
    return rest;
  }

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

  /**
   * Client IP as Express derived it under TRUSTED_PROXIES (B6). The old
   * version took the LEFT-most X-Forwarded-For entry, which the client
   * chooses — see common/http/client-ip.ts.
   */
  private getClientIp(req: Request): string {
    return resolveClientIp(req);
  }
}
