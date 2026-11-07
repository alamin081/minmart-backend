import { Body, Controller, Get, Post, HttpCode, HttpStatus, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { Request, Response } from 'express';
import {
  CookieSettings,
  clearAuthCookies,
  cookieSettings,
  issueAuthCookies,
  resolveRefreshTransport,
} from './auth-cookies';
import { ClientContext, deviceLabel, isMobilePlatform, resolveClientContext } from './client-platform';
import { CookieCredential } from '../common/guards/csrf.guard';
import { AllowWhilePasswordChangeRequired } from '../common/guards/must-change-password.guard';
import { resolveClientIp } from '../common/http/client-ip';
import { RefreshSessionThrottleGuard } from './refresh-session-throttle.guard';
import { AccountRateLimit, AccountRateLimitGuard } from './account-rate-limit.guard';
import { RATE_LIMITS, ipTracker, throttle, userOrIpTracker } from '../config/rate-limits';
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
 * Per-route rate limits for the credential endpoints (AUTH-2).
 *
 * These override the global user-or-IP limit. They always count per
 * client IP, even when a token is sent, and they are high on purpose:
 * thousands of customers can share one carrier NAT address (S7). The
 * account-side limits sit next to them — LoginAttemptsService (per-phone
 * delay, per-IP failure cap), RefreshSessionThrottleGuard (per session),
 * AccountRateLimitGuard (per phone / e-mail). Values and
 * env keys: config/rate-limits.ts.
 */
const LOGIN_THROTTLE = { default: throttle(RATE_LIMITS.loginIp, ipTracker) };
const REFRESH_THROTTLE = { default: throttle(RATE_LIMITS.refreshIp, ipTracker) };
const RESET_THROTTLE = { default: throttle(RATE_LIMITS.resetIp, ipTracker) };
const SIGNUP_THROTTLE = { default: throttle(RATE_LIMITS.signupIp, ipTracker) };
/** Signed-in route: per user, never per IP. */
const CHANGE_PASSWORD_THROTTLE = { default: throttle(RATE_LIMITS.changePassword, userOrIpTracker) };

@ApiTags('Auth')
// AUTH-1: documented for the mobile contract (docs/mobile/MOBILE_AUTH_CONTRACT.md)
@ApiHeader({
  name: 'X-Client-Platform',
  required: false,
  enum: ['web', 'android', 'ios'],
  description: 'android|ios opens a mobile session at login/signup (body tokens, no cookies, 30 d idle / 90 d absolute). Missing or unknown = web. Refresh follows the stored session, not this header.',
})
@ApiHeader({ name: 'X-App-Version', required: false, description: 'Mobile app version, e.g. 0.1.0 (stored on the session; [0-9A-Za-z._+-], max 32).' })
@Controller('auth')
export class AuthenticationController {
  constructor(private readonly authService: AuthenticationService) {}

  @Public()
  @Throttle(SIGNUP_THROTTLE)
  @AccountRateLimit({ name: 'signup-phone', field: 'phone', kind: 'phone', spec: RATE_LIMITS.signupPhone })
  @UseGuards(AccountRateLimitGuard)
  @Post('signup')
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiStandardErrors()
  async signup(@Body() dto: SignupDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const client = resolveClientContext(req);
    const deviceInfo = deviceLabel(client, req.headers['user-agent']);
    const ip = this.getClientIp(req);
    return this.withSessionCookies(res, await this.authService.signup(dto, deviceInfo, ip, client), client);
  }

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with phone and password' })
  @ApiStandardErrors()
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const client = resolveClientContext(req);
    const deviceInfo = deviceLabel(client, req.headers['user-agent']);
    const ip = this.getClientIp(req);
    try {
      return this.withSessionCookies(res, await this.authService.login(dto, deviceInfo, ip, client), client);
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

    // AUTH-1: a body token whose session is STORED as android/ios takes the
    // mobile path — body transport after the cutover, no cookies set or
    // cleared, any mm_rt cookie ignored. The decision comes from the session
    // row named by the (signature-checked) token, never from a header, so a
    // web session cannot opt in by claiming to be an app.
    if (typeof dto.refresh_token === 'string' && dto.refresh_token !== '') {
      const platform = await this.authService.refreshTokenPlatform(dto.refresh_token);
      if (platform && isMobilePlatform(platform)) {
        return this.authService.refreshTokens({ refresh_token: dto.refresh_token }, { deviceType: platform });
      }
    }

    // Web rules, unchanged. CsrfGuard has already checked X-CSRF-Token when
    // the cookie alone is the credential.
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
  async logout(@CurrentUser() user: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.logout(user.sub, user.jti, user.sid, user.exp);
    // Only after the session is really revoked — a failed logout must not look successful.
    this.clearCookiesForWeb(req, res);
    return result;
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign out of every device (revokes all sessions)' })
  @ApiStandardErrors()
  async logoutAll(@CurrentUser() user: JwtPayload, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.logoutAll(user.sub, user.jti, user.exp);
    // Only after the revocation succeeded, as for logout.
    this.clearCookiesForWeb(req, res);
    return result;
  }

  @ApiBearerAuth('access-token')
  @AllowWhilePasswordChangeRequired()
  @Throttle(CHANGE_PASSWORD_THROTTLE)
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
    // AUTH-1: the new session keeps the platform of the calling session
    // (read from its row); the header only supplies the app version.
    const client: ClientContext = {
      platform: await this.authService.sessionPlatform(user.sid),
      appVersion: resolveClientContext(req).appVersion,
    };
    const result = await this.authService.changePassword(
      user.sub,
      user.jti,
      user.exp,
      dto,
      deviceLabel(client, req.headers['user-agent']),
      this.getClientIp(req),
      client,
    );
    // The new session for this device: same transport rules as login.
    return this.withSessionCookies(res, result, client);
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
  @AccountRateLimit(
    { name: 'forgot-email', field: 'email', kind: 'email', spec: RATE_LIMITS.forgotEmail },
    { name: 'forgot-phone', field: 'phone', kind: 'phone', spec: RATE_LIMITS.forgotPhone },
  )
  @UseGuards(AccountRateLimitGuard)
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a password reset email, by e-mail or by phone (the link goes to the account e-mail; same answer whether or not one exists)' })
  @ApiStandardErrors()
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Throttle(RESET_THROTTLE)
  @AccountRateLimit({ name: 'reset-email', field: 'email', kind: 'email', spec: RATE_LIMITS.resetEmail })
  @UseGuards(AccountRateLimitGuard)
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
  private withSessionCookies<T extends { refresh_token: string }>(res: Response, result: T, client: ClientContext) {
    // AUTH-1: a mobile session never gets cookies; its refresh token is in
    // the body, before and after the cutover (06 §5).
    if (isMobilePlatform(client.platform)) return result;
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

  /**
   * Logout: expire mm_rt/mm_csrf for browsers. A mobile client (header)
   * gets no Set-Cookie at all; clearing is housekeeping, not a security
   * step — the session itself is already revoked.
   */
  private clearCookiesForWeb(req: Request, res: Response): void {
    const cookies = cookieSettings();
    if (cookies.enabled && !isMobilePlatform(resolveClientContext(req).platform)) clearAuthCookies(res, cookies);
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
