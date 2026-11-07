import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationService } from './authentication.service';
import { AuthenticationController } from './authentication.controller';
import { UsersModule } from '../users/users.module';
import { EmailModule } from '../email/email.module';
import { HashingProvider } from './provider/hashing.provider';
import { BcryptProvider } from './provider/bcrypt.provider';
import { SessionsModule } from '../sessions/sessions.module';
import { DEFAULT_ACCESS_EXPIRY } from './token-policy';
import { User } from '../users/entities/user.entity';
import { AccountRecoveryService } from './account-recovery.service';
import { AdminPasswordResetController } from './admin-password-reset.controller';
import { AccountDeletionController } from './account-deletion.controller';
import { RefreshSessionThrottleGuard } from './refresh-session-throttle.guard';
import { LoginAttemptsService } from './login-attempts.service';

@Module({
  imports: [
    UsersModule,
    EmailModule,
    SessionsModule,
    TypeOrmModule.forFeature([User]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: config.get<string>('JWT_ACCESS_EXPIRY') || DEFAULT_ACCESS_EXPIRY,
        },
      }),
    }),
  ],
  providers: [
    AuthenticationService,
    AccountRecoveryService,
    RefreshSessionThrottleGuard,
    LoginAttemptsService,
    {
      provide: HashingProvider,
      useClass: BcryptProvider,
    },
  ],
  controllers: [AuthenticationController, AdminPasswordResetController, AccountDeletionController],
  // AccountRecoveryService: MustChangePasswordGuard (global, app.module) needs it.
  exports: [AuthenticationService, AccountRecoveryService, JwtModule],
})
export class AuthenticationModule {}
