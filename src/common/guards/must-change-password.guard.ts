import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AccountRecoveryService } from '../../authentication/account-recovery.service';
import { ErrorCode, coded } from '../errors/error-codes';

export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/**
 * Routes a user with must_change_password=true may still use (05 §2.5):
 * change-password, logout, logout-all, me and GET /sessions/my. Every
 * @Public() route — refresh, login, payment callbacks — is never checked.
 */
export const ALLOW_PENDING_PASSWORD_CHANGE = 'allowPendingPasswordChange';
export const AllowWhilePasswordChangeRequired = () => SetMetadata(ALLOW_PENDING_PASSWORD_CHANGE, true);

/**
 * B5b — after an admin-assisted reset the user must set their own
 * password before using anything else: 403 PASSWORD_CHANGE_REQUIRED.
 *
 * Runs after JwtAuthGuard. The flag is read from PostgreSQL on each
 * authenticated, non-allow-listed request (a primary-key lookup), never
 * from the token, so clearing it takes effect immediately.
 */
@Injectable()
export class MustChangePasswordGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly accountRecovery: AccountRecoveryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD_CHANGE, targets)) return true;

    const userId = context.switchToHttp().getRequest<Request & { user?: { sub?: number } }>().user?.sub;
    if (!userId) return true; // unauthenticated requests never got past JwtAuthGuard

    let required: boolean;
    try {
      required = await this.accountRecovery.mustChangePassword(userId);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new ServiceUnavailableException('Please try again.');
    }
    if (required) throw new ForbiddenException(coded(PASSWORD_CHANGE_REQUIRED, ErrorCode.PASSWORD_CHANGE_REQUIRED));
    return true;
  }
}
