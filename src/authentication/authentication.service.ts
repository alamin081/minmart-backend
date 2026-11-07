import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
  Optional,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UsersService } from '../users/users.service';
import { EmailService } from '../email/email.service';
import { HashingProvider } from './provider/hashing.provider';
import { SessionsService } from '../sessions/sessions.service';
import { TokenBlacklistService } from '../sessions/token-blacklist.service';
import {
  RotationOutcome,
  SESSION_LIFETIMES,
  SessionDeviceType,
  SessionRevocationReason,
} from '../sessions/session.constants';
import { ClientContext, WEB_CLIENT, isMobilePlatform } from './client-platform';
import { ErrorCode, coded } from '../common/errors/error-codes';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { AccountRecoveryService } from './account-recovery.service';
import { LoginAttemptsService } from './login-attempts.service';
import {
  AUTH_LOGIN_FAILURE_SPIKE,
  AUTH_LOGIN_SUCCEEDED,
  FAILURE_ALERT_THRESHOLDS,
  LoginFailureSpikeEvent,
  LoginSucceededEvent,
} from './security-events';
import { AccountStatus } from '../common/enums/account-status.enum';
import { Role } from '../common/enums/role.enum';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import {
  DEFAULT_ACCESS_EXPIRY,
  TOKEN_TYPE_ACCESS,
  TOKEN_TYPE_REFRESH,
  TOKEN_VERSION,
  checkRefreshToken,
  legacySunsetPassed,
} from './token-policy';
import * as crypto from 'crypto';

/**
 * AUTH-3: the one answer to a forgot-password request by phone. Identical
 * for an unknown number, an account without e-mail and one with e-mail.
 * Phone-only customers are told to contact support (an admin reset, B5b);
 * SMS recovery is AUTH-OTP.
 */
export const FORGOT_PASSWORD_PHONE_MESSAGE =
  'If this phone number has an account with an e-mail address, a reset link has been sent to that e-mail. ' +
  'Otherwise, please contact MinMart support to recover your account.';

@Injectable()
export class AuthenticationService {
  private readonly logger = new Logger(AuthenticationService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly hashingProvider: HashingProvider,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sessionsService: SessionsService,
    private readonly tokenBlacklistService: TokenBlacklistService,
    private readonly accountRecovery: AccountRecoveryService,
    // B7: always provided by AuthenticationModule. Optional only so test
    // modules built before B7 still compile; they get the in-memory
    // guard — the delay is never switched off.
    @Optional() loginAttempts?: LoginAttemptsService,
  ) {
    this.loginAttempts = loginAttempts ?? new LoginAttemptsService(null, configService);
  }

  private readonly loginAttempts: LoginAttemptsService;

  /**
   * User signup — creates a new user account
   */
  /**
   * AUTH-1: `client` is the platform of the new session (X-Client-Platform).
   * Signup always creates a USER, so the mobile customer-only rule
   * (MOBILE_CUSTOMER_ONLY) can never refuse it.
   */
  async signup(dto: SignupDto, deviceInfo?: string, ipAddress?: string, client: ClientContext = WEB_CLIENT) {
    const hashedPassword = await this.hashingProvider.hashpassword(dto.password);

    const user = await this.usersService.create({
      full_name: dto.full_name,
      email: dto.email,
      phone: dto.phone,
      password: hashedPassword,
      address: dto.address,
      role: Role.USER,
      status: AccountStatus.ACTIVE,
    });

    // Send welcome email if email provided
    if (user.email) {
      try {
        await this.emailService.sendWelcomeEmail(user.email, user.full_name);
      } catch (e) {
        this.logger.warn(`Welcome email failed: ${e.message}`);
      }
    }

    // Generate tokens with session
    const sessionTokens = await this.openSession(user.id, user.phone, user.role, deviceInfo, ipAddress, client);
    // B2: users.refresh_token is no longer written (the session row holds the hash).

    return {
      message: 'Account created successfully',
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      ...sessionTokens,
    };
  }

  /**
   * User login
   */
  async login(dto: LoginDto, deviceInfo?: string, ipAddress?: string, client: ClientContext = WEB_CLIENT) {
    // B7: progressive delay on failures; 429 for a parallel attempt from
    // the same (phone, IP). See LoginAttemptsService for the policy.
    const attempt = await this.loginAttempts.begin(dto.phone, ipAddress);
    try {
      const user = await this.usersService.findByPhone(dto.phone);

      // B7: an unknown phone costs a bcrypt compare too, and both cases
      // take the same failure path below — same counter, same delay,
      // same message — so neither timing nor the delay reveals whether
      // the number has an account.
      const isPasswordValid = user
        ? await this.hashingProvider.comparePassword(dto.password, user.password)
        : (await this.hashingProvider.comparePassword(dto.password, await this.unknownUserHash())) && false;

      if (!user || !isPasswordValid) {
        const failures = await attempt.fail();
        // B7b-2: crossing 10 / 25 / 50 failures for this phone raises an alert (async).
        if (FAILURE_ALERT_THRESHOLDS.includes(failures)) {
          this.emitSecurityEvent<LoginFailureSpikeEvent>(AUTH_LOGIN_FAILURE_SPIKE, {
            userId: user?.id ?? null,
            failures,
            ipAddress: ipAddress ?? null,
            at: new Date(),
          });
        }
        throw new UnauthorizedException(coded('Invalid phone or password', ErrorCode.INVALID_CREDENTIALS));
      }

      // B7: account status only after the password is proven, so a
      // stranger cannot learn that a number belongs to a suspended or
      // inactive account (before B7 this answered 403 to any password).
      if (user.status === AccountStatus.SUSPENDED) {
        throw new ForbiddenException(coded('Account has been suspended', ErrorCode.ACCOUNT_SUSPENDED));
      }

      if (user.status === AccountStatus.INACTIVE) {
        throw new ForbiddenException(coded('Account is inactive', ErrorCode.ACCOUNT_INACTIVE));
      }

      // AUTH-1 (owner decision): the mobile app is for customers only.
      // Checked after the password, like the status checks, so the answer
      // reveals nothing to someone who does not know it — and that person
      // could sign in on the web anyway. Neither a success nor a failure
      // for LoginAttemptsService: the failure counter is not reset (no
      // succeed()) and not raised (a correct password is not a guess), so
      // this path cannot be used to clear or to inflate it. No session.
      this.assertMobileAllowed(user.id, user.role, client);

      await attempt.succeed();

      const sessionTokens = await this.openSession(user.id, user.phone, user.role, deviceInfo, ipAddress, client);
      // B2: users.refresh_token is no longer written (the session row holds the hash).

      // B7b-2: new-device check runs after the response, never in its way.
      this.emitSecurityEvent<LoginSucceededEvent>(AUTH_LOGIN_SUCCEEDED, {
        userId: user.id,
        sessionId: this.sessionIdOf(sessionTokens.access_token),
        deviceInfo: deviceInfo ?? null,
        ipAddress: ipAddress ?? null,
        at: new Date(),
      });

      return {
        message: 'Login successful',
        user: {
          id: user.id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          role: user.role,
        },
        ...sessionTokens,
      };
    } finally {
      await attempt.release();
    }
  }

  /**
   * B7b-2: hand a security event to its listener. Listeners run async
   * (@OnEvent { async: true }); this never throws into the login path.
   */
  private emitSecurityEvent<T>(name: string, payload: T): void {
    try {
      this.eventEmitter.emit(name, payload);
    } catch (e) {
      this.logger.warn(`Security event ${name} not emitted: ${(e as Error).name}`);
    }
  }

  /** The session id inside a token this service just signed (no verification needed). */
  private sessionIdOf(accessToken: string | undefined): string | null {
    try {
      const sid = (this.jwtService.decode(accessToken ?? '') as { sid?: unknown } | null)?.sid;
      return typeof sid === 'string' ? sid : null;
    } catch {
      return null;
    }
  }

  /**
   * A bcrypt hash of a random value, made once per process: comparing
   * against it costs what a real compare costs and can never match.
   */
  private unknownUserHashPromise: Promise<string> | null = null;
  private unknownUserHash(): Promise<string> {
    this.unknownUserHashPromise ??= this.hashingProvider.hashpassword(crypto.randomBytes(24).toString('hex'));
    return this.unknownUserHashPromise;
  }

  /**
   * Refresh access token using refresh token
   */
  // B3: the token may come from the body or the mm_rt cookie; the
  // controller resolves which and always passes a concrete string.
  //
  // AUTH-1: `opts.deviceType` is the session's stored platform when the
  // caller already looked it up; otherwise it is read here. It sets the
  // new refresh token's lifetime — never a request header.
  async refreshTokens(dto: { refresh_token: string }, opts?: { deviceType?: SessionDeviceType }) {
    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(dto.refresh_token, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
      });

      // B2: right token type; legacy formats only until the sunset.
      const verdict = checkRefreshToken(payload, this.legacySunsetPassed());
      if (!verdict.ok) {
        throw new UnauthorizedException(coded(verdict.reason, ErrorCode.TOKEN_INVALID));
      }

      // By id, not phone: since B2 the refresh token carries no phone.
      // The role put into the new access token comes from this row, so
      // a role change takes effect at the next refresh.
      const user = await this.usersService.findById(payload.sub);

      // ── GAP-05: the account must still be usable ──────────────
      //
      // Access tokens live for minutes, refresh tokens for days, so a
      // suspension that is not enforced here is not enforced at all: a
      // suspended user simply refreshes their way back in indefinitely.
      // updateStatus() revokes sessions at the moment of suspension,
      // but that only covers accounts suspended while this code is
      // running — it does not cover a row whose status was changed by a
      // migration, a console session, or an older build. The check is
      // therefore made here as well, against the live row.
      //
      // Revoking on the way out is deliberate: reaching this line means
      // a live session still exists for an account that may not use
      // one, whatever put it there.
      if (user.status !== AccountStatus.ACTIVE) {
        await this.revokeSessionsForInactiveAccount(user.id, user.status);
        throw new UnauthorizedException(
          coded(
            'ACCOUNT_INACTIVE',
            user.status === AccountStatus.SUSPENDED ? ErrorCode.ACCOUNT_SUSPENDED : ErrorCode.ACCOUNT_INACTIVE,
          ),
        );
      }

      // ── Session-aware path (new tokens with sid) ──
      if (payload.sid) {
        const deviceType = opts?.deviceType ?? (await this.sessionPlatform(payload.sid));
        // Minted before the compare-and-set, which needs the new hash.
        // If this request loses, they are discarded and never returned.
        const tokens = await this.generateTokens(user.id, user.phone, user.role, payload.sid, deviceType);
        const outcome = await this.sessionsService.rotateSession(
          payload.sid,
          dto.refresh_token,
          tokens.refresh_token,
        );

        switch (outcome) {
          case RotationOutcome.ROTATED:
            // B2: users.refresh_token is no longer written; the session
            // row is the only record of a refresh token.
            return { message: 'Tokens refreshed successfully', rotated: true, ...tokens };

          case RotationOutcome.GRACE:
            // Another request rotated this token moments ago (a second
            // tab, a retried request). Option (C): issue nothing — no
            // raw token is kept to replay — and tell the caller to keep
            // the tokens it already has. The session is not extended.
            return { message: 'Token already rotated', rotated: false };

          case RotationOutcome.REUSE_DETECTED:
            // The family is already revoked by SessionsService. The
            // response is deliberately identical to any other refusal of
            // a revoked session — same message, same code (AUTH-1): a
            // distinct code would tell whoever holds a copied token that
            // the copy was detected, and would let an old token be probed
            // for "was this ever rotated?".
            throw new UnauthorizedException(coded('Invalid or revoked session', ErrorCode.SESSION_REVOKED));

          default:
            throw new UnauthorizedException(
              coded('Invalid or revoked session', await this.refusedSessionCode(payload.sid)),
            );
        }
      }

      // ── Legacy path (old tokens without sid) — until the sunset ──
      return await this.migrateLegacyRefresh(payload, dto.refresh_token);
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      // AUTH-1: an expired refresh token means the session is over (log in
      // again); anything else is a token we did not issue or cannot read.
      const expired = (err as Error | undefined)?.name === 'TokenExpiredError';
      throw new UnauthorizedException(
        coded('Invalid or expired refresh token', expired ? ErrorCode.SESSION_EXPIRED : ErrorCode.TOKEN_INVALID),
      );
    }
  }

  /**
   * AUTH-1: the stored platform of a session; `web` when unknown or when
   * the lookup fails (web is the strictest transport rule, so failing to
   * it never opens anything).
   */
  async sessionPlatform(sessionId: string | undefined): Promise<SessionDeviceType> {
    if (!sessionId) return SessionDeviceType.WEB;
    try {
      return (await this.sessionsService.getDeviceType(sessionId)) ?? SessionDeviceType.WEB;
    } catch {
      return SessionDeviceType.WEB;
    }
  }

  /**
   * AUTH-1: the stored platform of the session a refresh token names, read
   * BEFORE the transport is chosen. The signature is verified (an attacker
   * cannot name another session), expiry is not: an expired mobile token
   * must still take the mobile path, to be refused there with
   * SESSION_EXPIRED rather than with a web transport error. Null when the
   * token is not ours or names no session.
   */
  async refreshTokenPlatform(refreshToken: string): Promise<SessionDeviceType | null> {
    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
        ignoreExpiration: true,
      });
      if (payload.typ !== undefined && payload.typ !== TOKEN_TYPE_REFRESH) return null;
      if (!payload.sid) return null;
      return await this.sessionsService.getDeviceType(payload.sid);
    } catch {
      return null;
    }
  }

  /** SESSION_EXPIRED when the session merely ran out; SESSION_REVOKED otherwise. */
  private async refusedSessionCode(sessionId: string | undefined): Promise<ErrorCode> {
    if (!sessionId) return ErrorCode.SESSION_REVOKED;
    try {
      return (await this.sessionsService.getSessionState(sessionId)) === 'expired'
        ? ErrorCode.SESSION_EXPIRED
        : ErrorCode.SESSION_REVOKED;
    } catch {
      return ErrorCode.SESSION_REVOKED;
    }
  }

  /** AUTH-1 (owner decision): mobile sessions are for customers (Role.USER) only. */
  private assertMobileAllowed(userId: number, role: Role, client: ClientContext): void {
    if (isMobilePlatform(client.platform) && role !== Role.USER) {
      this.logger.warn(`Mobile sign-in refused for non-customer account ${userId}`);
      throw new ForbiddenException(
        coded('Staff accounts cannot sign in to the customer app', ErrorCode.MOBILE_CUSTOMER_ONLY),
      );
    }
  }

  /**
   * Revoke every session of an account that is no longer ACTIVE.
   *
   * Best effort: the caller is about to refuse the refresh either way,
   * and a failure to clean up must not turn a 401 into a 500. The
   * failure is logged so it is visible rather than silent.
   *
   * No raw token, password or header is logged here — only the user id
   * and the status that caused the refusal.
   */
  private async revokeSessionsForInactiveAccount(
    userId: number,
    status: AccountStatus,
  ): Promise<void> {
    try {
      const revoked = await this.sessionsService.revokeAllUserSessions(
        userId,
        SessionRevocationReason.ACCOUNT_SUSPENDED,
      );
      this.logger.warn(
        `Refresh refused for ${status} account ${userId}; revoked ${revoked} session(s)`,
      );
    } catch (error) {
      this.logger.error(
        `Refresh refused for ${status} account ${userId}, but session revocation failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  /**
   * Logout — invalidates session + blacklists current access token
   */
  /**
   * Logout (B1.5 order):
   *   1–2. Blacklist the access token — Redis when it answers, this
   *        instance's memory always (TokenBlacklistService).
   *   3–4. Revoke the PostgreSQL session — the guarantee every instance
   *        honours. If that fails, logout FAILS: a success response must
   *        never come back while the session is still live.
   *
   * A legacy token without sid has no session to revoke; it is covered
   * by the blacklist alone until the B2 sunset.
   */
  async logout(userId: number, jti?: string, sid?: string, exp?: number) {
    // Blacklist the current access token's JTI for instant invalidation
    await this.blacklistAccessToken(jti, exp);
    // Revoke the session. Previously every error here was swallowed and
    // logout still reported success.
    if (sid) {
      try {
        await this.sessionsService.revokeSession(sid, SessionRevocationReason.USER_LOGOUT);
      } catch (err) {
        // No such row: nothing is left to revoke (an already-revoked
        // session does not throw — revokeSession keeps it revoked).
        if (!(err instanceof NotFoundException)) {
          this.logger.error(`Logout could not revoke session ${sid} for user ${userId}`);
          throw new ServiceUnavailableException('Logout could not be completed. Please try again.');
        }
      }
    }
    // Backward compat: clear legacy refresh_token
    await this.usersService.updateRefreshToken(userId, null);
    return { message: 'Logged out successfully' };
  }

  /**
   * B5 — sign out of every device (05 §2.3).
   *
   * Every live session goes in one statement (USER_LOGOUT_ALL). The
   * calling access token is also blacklisted; the other devices' access
   * tokens die with their sessions, because JwtAuthGuard checks the
   * session in PostgreSQL on every request (B1.6). Like logout, this
   * never reports success when the revocation did not happen.
   */
  async logoutAll(userId: number, jti?: string, exp?: number) {
    await this.blacklistAccessToken(jti, exp);
    let revoked: number;
    try {
      revoked = await this.sessionsService.revokeAllUserSessions(userId, SessionRevocationReason.USER_LOGOUT_ALL);
    } catch {
      this.logger.error(`Logout-all could not revoke sessions for user ${userId}`);
      throw new ServiceUnavailableException('Logout could not be completed. Please try again.');
    }
    await this.usersService.updateRefreshToken(userId, null);
    return { message: 'Logged out of all devices', revoked };
  }

  /**
   * B5 — change password while signed in (GAP-18, 05 §2.4).
   *
   * The current password is checked against the hash read straight from
   * PostgreSQL (no cache exists). On success every session is revoked
   * with PASSWORD_CHANGED and a fresh session is opened for the calling
   * device, so the user stays signed in where they are and nowhere else.
   *
   * Sessions are revoked both before and after the hash is written: the
   * first pass means a failure later leaves the user signed out rather
   * than with old sessions alive; the second catches a login made with
   * the old password in between.
   *
   * A wrong current password is 400, not 401 — a 401 would make the web
   * client treat its access token as expired and refresh/retry.
   */
  async changePassword(
    userId: number,
    jti: string | undefined,
    exp: number | undefined,
    dto: ChangePasswordDto,
    deviceInfo?: string,
    ipAddress?: string,
    // AUTH-1: the platform of the CALLING session (the controller reads it
    // from the session row, not from a header), so a password change keeps
    // a web session web and a mobile session mobile.
    client: ClientContext = WEB_CLIENT,
  ) {
    const account = await this.usersService.findById(userId);
    const user = await this.usersService.findByPhone(account.phone);
    if (!user || user.id !== userId) {
      throw new UnauthorizedException(coded('Invalid session', ErrorCode.TOKEN_INVALID));
    }
    if (user.status !== AccountStatus.ACTIVE) {
      throw new ForbiddenException(coded('Account is not active', this.inactiveCode(user.status)));
    }
    this.assertMobileAllowed(user.id, user.role, client);
    if (!(await this.hashingProvider.comparePassword(dto.current_password, user.password))) {
      throw new BadRequestException('Current password is incorrect');
    }
    if (dto.new_password === dto.current_password) {
      throw new BadRequestException('New password must be different from the current password');
    }

    const hashed = await this.hashingProvider.hashpassword(dto.new_password);
    try {
      await this.sessionsService.revokeAllUserSessions(userId, SessionRevocationReason.PASSWORD_CHANGED);
    } catch {
      this.logger.error(`Password change aborted for user ${userId}: sessions could not be revoked`);
      throw new ServiceUnavailableException('Password could not be changed. Please try again.');
    }
    // B5b: one UPDATE writes the hash AND clears must_change_password.
    await this.accountRecovery.setOwnPassword(userId, hashed);
    await this.sessionsService.revokeAllUserSessions(userId, SessionRevocationReason.PASSWORD_CHANGED);
    await this.blacklistAccessToken(jti, exp);
    await this.usersService.updateRefreshToken(userId, null);
    this.logger.log(`Password changed for user ${userId}; all sessions revoked, current device re-issued`);

    const tokens = await this.openSession(user.id, user.phone, user.role, deviceInfo, ipAddress, client);
    return { message: 'Password changed successfully', ...tokens };
  }

  /**
   * AUTH-3 — a customer deletes their own account (App Store 5.1.1(v),
   * Google Play account deletion). The same path for web and mobile.
   *
   * Order of checks: the password first, so nobody holding only a stolen
   * access token learns the role or the order state. A wrong password is
   * 400 (not 401), as in change-password, so no client treats it as an
   * expired token and refreshes. Staff accounts are never deleted here.
   * Orders still being fulfilled block the deletion (409): the rider needs
   * the address and phone until delivery.
   */
  async deleteOwnAccount(
    userId: number,
    jti: string | undefined,
    exp: number | undefined,
    dto: DeleteAccountDto,
    ipAddress?: string,
  ) {
    const account = await this.usersService.findById(userId);
    const user = await this.usersService.findByPhone(account.phone);
    if (!user || user.id !== userId) {
      throw new UnauthorizedException(coded('Invalid session', ErrorCode.TOKEN_INVALID));
    }
    if (user.status !== AccountStatus.ACTIVE) {
      throw new ForbiddenException(coded('Account is not active', this.inactiveCode(user.status)));
    }
    if (!(await this.hashingProvider.comparePassword(dto.password, user.password))) {
      throw new BadRequestException(coded('Password is incorrect', ErrorCode.INVALID_CREDENTIALS));
    }
    if (user.role !== Role.USER) {
      throw new ForbiddenException(
        coded('Staff accounts cannot be deleted here', ErrorCode.STAFF_ACCOUNT_NOT_DELETABLE),
      );
    }
    await this.usersService.assertNoActiveOrders(userId);

    await this.usersService.anonymizeAccount(userId, { by: 'self', actorId: userId, ipAddress });
    await this.blacklistAccessToken(jti, exp);
    return { message: 'Account deleted' };
  }

  private inactiveCode(status: AccountStatus): ErrorCode {
    return status === AccountStatus.SUSPENDED ? ErrorCode.ACCOUNT_SUSPENDED : ErrorCode.ACCOUNT_INACTIVE;
  }

  /**
   * B5 — the signed-in user (05 §2.6). Read from the database on every
   * call, so the role is never taken from the token. Only identity
   * fields: nothing password- or token-related.
   */
  async me(userId: number) {
    const user = await this.usersService.findById(userId).catch(() => null);
    if (!user) {
      throw new UnauthorizedException(coded('Invalid session', ErrorCode.TOKEN_INVALID));
    }
    if (user.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException(coded('Account is not active', this.inactiveCode(user.status)));
    }
    const { id, full_name, phone, email, role, status } = user;
    return { id, full_name, phone, email, role, status };
  }

  /** Blacklist an access token's jti for the rest of its own lifetime. */
  private async blacklistAccessToken(jti?: string, exp?: number): Promise<void> {
    if (!jti) return;
    // Use actual remaining lifetime from JWT exp, not a flat default
    const ttlSeconds = exp
      ? Math.max(exp - Math.floor(Date.now() / 1000), 0)
      : this.parseExpiryToSeconds(this.configService.get<string>('JWT_ACCESS_EXPIRY') || DEFAULT_ACCESS_EXPIRY);
    if (ttlSeconds > 0) {
      await this.tokenBlacklistService.blacklistToken(jti, ttlSeconds);
    }
  }

  /**
   * Forgot password — sends reset token via email
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    // AUTH-3: a phone-only request (no e-mail in the body). Same answer
    // whether the number is unknown, has no e-mail, or has one: the link
    // goes to the account's e-mail and the response never says which.
    if (dto.email === undefined && dto.phone !== undefined) {
      const user = await this.usersService.findByPhone(dto.phone);
      if (user?.email && user.status === AccountStatus.ACTIVE) {
        await this.sendResetLink(user.id, user.email, user.full_name);
      } else {
        // Same bcrypt cost as a real reset, so timing does not tell either.
        await this.hashingProvider.hashpassword(crypto.randomBytes(32).toString('hex'));
      }
      return { message: FORGOT_PASSWORD_PHONE_MESSAGE };
    }

    const user = await this.usersService.findByEmail(dto.email as string);

    // Always return success to prevent email enumeration
    if (!user) {
      return { message: 'If the email exists, a reset link has been sent' };
    }

    await this.sendResetLink(user.id, dto.email as string, user.full_name);
    return { message: 'If the email exists, a reset link has been sent' };
  }

  /** Store a fresh reset token (30 min) and e-mail the web reset link. */
  private async sendResetLink(userId: number, email: string, fullName: string): Promise<void> {
    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = await this.hashingProvider.hashpassword(resetToken);
    const expires = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await this.usersService.updatePasswordResetToken(userId, hashedToken, expires);

    // Send reset email
    try {
      const resetUrl = `${this.configService.get('FRONTEND_URL')}/reset-password?token=${resetToken}&email=${email}`;
      await this.emailService.sendPasswordResetEmail(email, fullName, resetUrl);
    } catch (e) {
      this.logger.warn(`Password reset email failed: ${e.message}`);
    }
  }

  /**
   * Reset password using token and email
   */
  async resetPassword(dto: ResetPasswordDto) {
    const { email, token, new_password } = dto;
    const user = await this.usersService.findByEmail(email);

    if (!user || !user.password_reset_token || !user.password_reset_expires) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    if (user.password_reset_expires < new Date()) {
      throw new BadRequestException('Reset token has expired');
    }

    const isTokenValid = await this.hashingProvider.comparePassword(
      token,
      user.password_reset_token,
    );

    if (!isTokenValid) {
      throw new BadRequestException('Invalid reset token');
    }

    const hashedPassword = await this.hashingProvider.hashpassword(new_password);
    // B5b: the user chose this password, so must_change_password is cleared too.
    await this.accountRecovery.setOwnPassword(user.id, hashedPassword);

    // Security fix: revoke ALL sessions on password reset
    await this.sessionsService.revokeAllUserSessions(user.id, SessionRevocationReason.PASSWORD_RESET);
    await this.usersService.updateRefreshToken(user.id, null);

    return { message: 'Password reset successfully' };
  }


  // ─── Private Helpers ──────────────────────────────────────────

  /**
   * Sign an access/refresh pair for a session (B2 token model).
   *
   * Each token gets its OWN jti — before B2 both shared one, so the
   * access token's blacklist entry also named the refresh token. The
   * refresh token carries no phone and no role; `typ` stops one kind
   * being presented as the other.
   */
  //
  // AUTH-1: a mobile refresh token lives as long as its session's idle
  // window (30 days), so an app opened once a fortnight stays signed in.
  // The session row (idle + absolute expiry, revocation) remains the
  // authority; the JWT exp is only an outer bound. Web is unchanged.
  private async generateTokens(
    userId: number,
    phone: string,
    role: Role,
    sessionId: string,
    deviceType: SessionDeviceType = SessionDeviceType.WEB,
  ) {
    const access = {
      sub: userId,
      phone,
      role,
      sid: sessionId,
      jti: crypto.randomUUID(),
      typ: TOKEN_TYPE_ACCESS,
      ver: TOKEN_VERSION,
    };
    const refresh = {
      sub: userId,
      sid: sessionId,
      jti: crypto.randomUUID(),
      typ: TOKEN_TYPE_REFRESH,
      ver: TOKEN_VERSION,
    };

    const [access_token, refresh_token] = await Promise.all([
      this.jwtService.signAsync(access, {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: this.configService.get<string>('JWT_ACCESS_EXPIRY') || DEFAULT_ACCESS_EXPIRY,
      }),
      this.jwtService.signAsync(refresh, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: isMobilePlatform(deviceType)
          ? `${SESSION_LIFETIMES[deviceType].idleDays}d`
          : this.configService.get<string>('JWT_REFRESH_EXPIRY') || '7d',
      }),
    ]);

    return { access_token, refresh_token };
  }

  /**
   * A refresh token from before sessions existed (no sid) — accepted
   * only until LEGACY_TOKEN_SUNSET_AT (checked by the caller).
   *
   * It is checked against users.refresh_token one last time; on success
   * the user is moved onto a real session (a new sid and a B2 token
   * pair), and users.refresh_token is cleared so the same legacy token
   * cannot be replayed. Every use is logged so the sunset can be timed
   * on evidence: `legacy_refresh_used`.
   */
  private async migrateLegacyRefresh(payload: JwtPayload, presented: string) {
    // users.refresh_token is select:false; findByPhone is the reader that
    // selects it. Legacy tokens always carried the phone, and the id must
    // still match the token's subject.
    const user = payload.phone ? await this.usersService.findByPhone(payload.phone) : null;
    if (!user || user.id !== payload.sub || !user.refresh_token) {
      throw new UnauthorizedException(coded('Invalid refresh token', ErrorCode.TOKEN_INVALID));
    }
    const matches = await this.hashingProvider.comparePassword(presented, user.refresh_token);
    if (!matches) {
      throw new UnauthorizedException(coded('Invalid refresh token', ErrorCode.TOKEN_INVALID));
    }

    this.logger.warn(`legacy_refresh_used user=${user.id} — migrated to a session`);
    const tokens = await this.openSession(user.id, user.phone, user.role);
    await this.usersService.updateRefreshToken(user.id, null);
    return { message: 'Tokens refreshed successfully', rotated: true, ...tokens };
  }

  /** LEGACY_TOKEN_SUNSET_AT has passed: sid-less / typ-less tokens are refused. */
  private legacySunsetPassed(): boolean {
    return legacySunsetPassed(this.configService.get<string>('LEGACY_TOKEN_SUNSET_AT'));
  }

  /**
   * Start a session for a fresh login or signup.
   *
   * The session id is chosen first and signed into the refresh token as
   * `sid`, so the row stores the hash of the very token the client
   * receives. (Before B1 a throwaway token without `sid` was hashed and a
   * second token returned; that only validated because bcrypt ignores
   * everything past 72 bytes.) AUTH-1: device_type comes from the
   * X-Client-Platform header at login/signup (web when absent or unknown)
   * and is never taken from the request body. Once stored it decides
   * transport and lifetimes for the life of the session.
   */
  private async openSession(
    userId: number,
    phone: string,
    role: Role,
    deviceInfo?: string,
    ipAddress?: string,
    client: ClientContext = WEB_CLIENT,
  ) {
    const sessionId = crypto.randomUUID();
    const tokens = await this.generateTokens(userId, phone, role, sessionId, client.platform);
    await this.sessionsService.createSession({
      sessionId,
      userId,
      refreshToken: tokens.refresh_token,
      deviceInfo: deviceInfo ?? null,
      ipAddress: ipAddress ?? null,
      deviceType: client.platform,
      appVersion: isMobilePlatform(client.platform) ? client.appVersion : null,
    });
    return tokens;
  }

  /** Parse time strings like '15m', '1h', '7d' to seconds */
  private parseExpiryToSeconds(expiry: string): number {
    const match = expiry.match(/^(\d+)([smhd])$/);
    if (!match) return 900; // default 15 min
    const value = parseInt(match[1], 10);
    const unit = match[2];
    switch (unit) {
      case 's': return value;
      case 'm': return value * 60;
      case 'h': return value * 3600;
      case 'd': return value * 86400;
      default: return 900;
    }
  }
}
