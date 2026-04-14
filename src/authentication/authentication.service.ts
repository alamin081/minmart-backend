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
  ) {}

  /**
   * User signup — creates a new user account
   */
  async signup(dto: SignupDto) {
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

    // Generate tokens
    const tokens = await this.generateTokens(user.id, user.phone, user.role);
    await this.updateRefreshToken(user.id, tokens.refresh_token);

    return {
      message: 'Account created successfully',
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      ...tokens,
    };
  }

  /**
   * User login
   */
  async login(dto: LoginDto) {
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

    const tokens = await this.generateTokens(user.id, user.phone, user.role);
    await this.updateRefreshToken(user.id, tokens.refresh_token);

    return {
      message: 'Login successful',
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      ...tokens,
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

      if (!user || !user.refresh_token) {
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

      return {
        message: 'Tokens refreshed successfully',
        ...tokens,
      };
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  /**
   * Logout — invalidates refresh token
   */
  async logout(userId: number) {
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
   * Reset password using token
   */
  async resetPassword(dto: ResetPasswordDto) {
    // Find users with pending reset tokens using query builder
    // since password_reset_token has select: false
    const user = await this.usersService.findByEmail(dto.token); // We need to find a different way

    // Actually, we need the email from the frontend as well
    // For simplicity, we'll search all users with non-null reset tokens
    // In production, the reset URL includes the email
    throw new BadRequestException(
      'Please provide the email address associated with the reset token',
    );
  }

  /**
   * Reset password with email + token
   */
  async resetPasswordWithEmail(email: string, token: string, newPassword: string) {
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

    const hashedPassword = await this.hashingProvider.hashpassword(newPassword);
    await this.usersService.updatePassword(user.id, hashedPassword);

    return { message: 'Password reset successfully' };
  }

  // ─── Private Helpers ──────────────────────────────────────────

  private async generateTokens(userId: number, phone: string, role: Role) {
    const payload = { sub: userId, phone, role };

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
}
