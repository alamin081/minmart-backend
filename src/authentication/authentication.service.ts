import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UsersService } from '../users/users.service';
import { EmailService } from '../email/email.service';
import { HashingProvider } from './provider/hashing.provider';
import { SessionsService } from '../sessions/sessions.service';
import { TokenBlacklistService } from '../sessions/token-blacklist.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { AccountStatus } from '../common/enums/account-status.enum';
import { Role } from '../common/enums/role.enum';
import * as crypto from 'crypto';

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
  ) {}

  /**
   * User signup — creates a new user account
   */
  async signup(dto: SignupDto, deviceInfo?: string, ipAddress?: string) {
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
    const tokens = await this.generateTokens(user.id, user.phone, user.role);
    const sessionId = await this.sessionsService.createSession(
      user.id, tokens.refresh_token, deviceInfo ?? null, ipAddress ?? null, this.getRefreshExpiryMs(),
    );
    // Re-generate with session ID embedded in JWT
    const sessionTokens = await this.generateTokens(user.id, user.phone, user.role, sessionId);
    // Backward compat: still write to users.refresh_token
    await this.updateRefreshToken(user.id, sessionTokens.refresh_token);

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
  async login(dto: LoginDto, deviceInfo?: string, ipAddress?: string) {
    const user = await this.usersService.findByPhone(dto.phone);

    if (!user) {
      throw new UnauthorizedException('Invalid phone or password');
    }

    if (user.status === AccountStatus.SUSPENDED) {
      throw new ForbiddenException('Account has been suspended');
    }

    if (user.status === AccountStatus.INACTIVE) {
      throw new ForbiddenException('Account is inactive');
    }

    const isPasswordValid = await this.hashingProvider.comparePassword(
      dto.password,
      user.password,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid phone or password');
    }

    // Generate initial tokens to get the refresh token value
    const tokens = await this.generateTokens(user.id, user.phone, user.role);
    // Create session with the refresh token
    const sessionId = await this.sessionsService.createSession(
      user.id, tokens.refresh_token, deviceInfo ?? null, ipAddress ?? null, this.getRefreshExpiryMs(),
    );
    // Re-generate with session ID embedded in JWT
    const sessionTokens = await this.generateTokens(user.id, user.phone, user.role, sessionId);
    // Backward compat: still write to users.refresh_token
    await this.updateRefreshToken(user.id, sessionTokens.refresh_token);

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
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshTokens(dto: RefreshTokenDto) {
    try {
      const payload = await this.jwtService.verifyAsync(dto.refresh_token, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
      });

      const user = await this.usersService.findByPhone(payload.phone);
      if (!user) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      // ── Session-aware path (new tokens with sid) ──
      if (payload.sid) {
        const isValid = await this.sessionsService.validateSession(payload.sid, dto.refresh_token);
        if (!isValid) {
          throw new UnauthorizedException('Invalid or revoked session');
        }
        const tokens = await this.generateTokens(user.id, user.phone, user.role, payload.sid);
        await this.sessionsService.rotateSession(payload.sid, tokens.refresh_token, this.getRefreshExpiryMs());
        // Backward compat
        await this.updateRefreshToken(user.id, tokens.refresh_token);
        return { message: 'Tokens refreshed successfully', ...tokens };
      }

      // ── Legacy path (old tokens without sid) ──
      if (!user.refresh_token) {
        throw new UnauthorizedException('Invalid refresh token');
      }
      const isTokenValid = await this.hashingProvider.comparePassword(
        dto.refresh_token,
        user.refresh_token,
      );
      if (!isTokenValid) {
        throw new UnauthorizedException('Invalid refresh token');
      }
      const tokens = await this.generateTokens(user.id, user.phone, user.role);
      await this.updateRefreshToken(user.id, tokens.refresh_token);
      return { message: 'Tokens refreshed successfully', ...tokens };
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  /**
   * Logout — invalidates session + blacklists current access token
   */
  async logout(userId: number, jti?: string, sid?: string, exp?: number) {
    // Revoke session if available
    if (sid) {
      try { await this.sessionsService.revokeSession(sid); } catch { /* session may already be revoked */ }
    }
    // Blacklist the current access token's JTI for instant invalidation
    if (jti) {
      // Use actual remaining lifetime from JWT exp, not flat 15 min
      let ttlSeconds: number;
      if (exp) {
        ttlSeconds = Math.max(exp - Math.floor(Date.now() / 1000), 0);
      } else {
        ttlSeconds = this.parseExpiryToSeconds(this.configService.get<string>('JWT_ACCESS_EXPIRY') || '15m');
      }
      if (ttlSeconds > 0) {
        await this.tokenBlacklistService.blacklistToken(jti, ttlSeconds);
      }
    }
    // Backward compat: clear legacy refresh_token
    await this.usersService.updateRefreshToken(userId, null);
    return { message: 'Logged out successfully' };
  }

  /**
   * Forgot password — sends reset token via email
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.usersService.findByEmail(dto.email);

    // Always return success to prevent email enumeration
    if (!user) {
      return { message: 'If the email exists, a reset link has been sent' };
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = await this.hashingProvider.hashpassword(resetToken);
    const expires = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await this.usersService.updatePasswordResetToken(user.id, hashedToken, expires);

    // Send reset email
    try {
      const resetUrl = `${this.configService.get('FRONTEND_URL')}/reset-password?token=${resetToken}&email=${dto.email}`;
      await this.emailService.sendPasswordResetEmail(dto.email, user.full_name, resetUrl);
    } catch (e) {
      this.logger.warn(`Password reset email failed: ${e.message}`);
    }

    return { message: 'If the email exists, a reset link has been sent' };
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
    await this.usersService.updatePassword(user.id, hashedPassword);

    // Security fix: revoke ALL sessions on password reset
    await this.sessionsService.revokeAllUserSessions(user.id);
    await this.usersService.updateRefreshToken(user.id, null);

    return { message: 'Password reset successfully' };
  }


  // ─── Private Helpers ──────────────────────────────────────────

  private async generateTokens(userId: number, phone: string, role: Role, sessionId?: string) {
    const jti = crypto.randomUUID();
    const payload = { sub: userId, phone, role, jti, ...(sessionId && { sid: sessionId }) };

    const [access_token, refresh_token] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: this.configService.get<string>('JWT_ACCESS_EXPIRY') || '15m',
      }),
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.configService.get<string>('JWT_REFRESH_EXPIRY') || '7d',
      }),
    ]);

    return { access_token, refresh_token };
  }

  private async updateRefreshToken(userId: number, refreshToken: string) {
    const hashedToken = await this.hashingProvider.hashpassword(refreshToken);
    await this.usersService.updateRefreshToken(userId, hashedToken);
  }

  /** Parse JWT_REFRESH_EXPIRY (e.g. '7d') to milliseconds */
  private getRefreshExpiryMs(): number {
    const expiry = this.configService.get<string>('JWT_REFRESH_EXPIRY') || '7d';
    return this.parseExpiryToSeconds(expiry) * 1000;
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
