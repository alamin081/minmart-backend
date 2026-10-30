import { ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { User } from '../users/entities/user.entity';
import { HashingProvider } from './provider/hashing.provider';
import { SessionsService } from '../sessions/sessions.service';
import { SessionRevocationReason } from '../sessions/session.constants';
import { AuditService } from '../audit/audit.service';

/** Audit action written for every admin-assisted reset. */
export const ADMIN_PASSWORD_RESET = 'ADMIN_PASSWORD_RESET';

/**
 * 16 characters of base64url = 96 bits from the CSPRNG. Within the
 * signup/change-password length rules (6–50) and easy to read out.
 */
export function generateTemporaryPassword(): string {
  return randomBytes(12).toString('base64url');
}

/**
 * ============================================================
 * B5b — must_change_password and the admin-assisted reset
 * ============================================================
 *
 * Phone-only users cannot self-serve a reset yet (no SMS). Interim
 * (05 §2.5, GAP-04): a SUPER_ADMIN sets a one-time temporary password
 * and the user must replace it before doing anything else.
 *
 * Every read here goes straight to PostgreSQL — there is no cache.
 * The temporary password exists only in the HTTP response: it is never
 * logged, audited or stored except as its hash.
 */
@Injectable()
export class AccountRecoveryService {
  private readonly logger = new Logger(AccountRecoveryService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly hashing: HashingProvider,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  /** True when this user must replace an admin-issued password. */
  async mustChangePassword(userId: number): Promise<boolean> {
    const row = await this.users.findOne({ where: { id: userId }, select: ['id', 'must_change_password'] });
    return row?.must_change_password === true;
  }

  /**
   * The user sets their own password: new hash, flag cleared and any
   * pending e-mail reset token voided — one UPDATE.
   */
  async setOwnPassword(userId: number, passwordHash: string): Promise<void> {
    await this.users
      .createQueryBuilder()
      .update(User)
      .set({
        password: passwordHash,
        must_change_password: false,
        password_reset_token: () => 'NULL',
        password_reset_expires: () => 'NULL',
      })
      .where('id = :id', { id: userId })
      .execute();
  }

  /**
   * SUPER_ADMIN resets someone else's password.
   *
   * - Not your own account: use /auth/change-password (it checks the
   *   current password; this route does not).
   * - Another SUPER_ADMIN may be reset — there must be a way back into a
   *   locked-out admin account — and it is audited like any other.
   * - Sessions are revoked before and after the write (PASSWORD_RESET):
   *   if the first revoke fails nothing changes (503); the second catches
   *   a login made with the old password in between.
   */
  async adminResetPassword(actorId: number, targetId: number, ipAddress?: string) {
    if (actorId === targetId) {
      throw new ForbiddenException('Use /auth/change-password to change your own password');
    }
    const target = await this.users.findOne({ where: { id: targetId }, select: ['id', 'role', 'status'] });
    if (!target) {
      throw new NotFoundException('User not found');
    }

    const temporaryPassword = generateTemporaryPassword();
    const hash = await this.hashing.hashpassword(temporaryPassword);

    let revoked: number;
    try {
      revoked = await this.sessions.revokeAllUserSessions(targetId, SessionRevocationReason.PASSWORD_RESET);
    } catch {
      this.logger.error(`Admin reset aborted for user ${targetId}: sessions could not be revoked`);
      throw new ServiceUnavailableException('Password could not be reset. Please try again.');
    }
    await this.users
      .createQueryBuilder()
      .update(User)
      .set({
        password: hash,
        must_change_password: true,
        password_reset_token: () => 'NULL',
        password_reset_expires: () => 'NULL',
        refresh_token: () => 'NULL',
      })
      .where('id = :id', { id: targetId })
      .execute();
    revoked += await this.sessions.revokeAllUserSessions(targetId, SessionRevocationReason.PASSWORD_RESET);

    // Who, whom, when (row timestamp), from where. Never the password.
    await this.audit.log({
      userId: actorId,
      action: ADMIN_PASSWORD_RESET,
      entityType: 'user',
      entityId: targetId,
      newValues: { must_change_password: true, target_role: target.role, sessions_revoked: revoked },
      ipAddress,
    });
    this.logger.warn(`Admin password reset: user ${targetId} by admin ${actorId}`);

    return {
      message: 'Temporary password issued. It is shown once; the user must change it at next sign-in.',
      user_id: targetId,
      temporary_password: temporaryPassword,
      must_change_password: true,
    };
  }
}
