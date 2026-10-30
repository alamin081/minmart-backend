/**
 * ============================================================
 * B7b-2 — security notifications (new device, failed sign-ins)
 * ============================================================
 *
 * Listens to the events the login path emits (authentication/
 * security-events.ts). Handlers run asynchronously (@OnEvent async) and
 * catch everything: a notification can never delay, fail or change a
 * login. Channel: an in-app notification always; an email as well when
 * the user has an address.
 *
 * New device — the browser + OS + device type of this sign-in (version
 * numbers dropped, so a browser update is not "new") has not been seen
 * for this user in NEW_DEVICE_LOOKBACK_DAYS. "Seen" = a Redis marker set
 * on every sign-in (90-day TTL; key = user id + hash of the signature, no
 * PII) OR an earlier session row with the same signature. The marker
 * matters because revoked sessions are deleted once expired (sessions
 * cron), so the table alone remembers logged-out devices for ~7 days.
 * Without Redis the table is the fallback.
 *
 * Failed sign-ins — at 10 / 25 / 50 failures for one phone number in the
 * window: an audit entry (action LOGIN_FAILURE_SPIKE, entity auth/<user
 * id or 0>), an in-app notice to every active SUPER_ADMIN, and — once,
 * at 25 — to the account owner. Never a lock; never the phone number.
 */

import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Not, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { NotificationsService } from './notifications.service';
import { EmailService } from '../email/email.service';
import { AuditService } from '../audit/audit.service';
import { RedisService } from '../redis/redis.service';
import { User } from '../users/entities/user.entity';
import { UserSession } from '../sessions/entities/user-session.entity';
import { Role } from '../common/enums/role.enum';
import { AccountStatus } from '../common/enums/account-status.enum';
import {
  AUTH_LOGIN_FAILURE_SPIKE,
  AUTH_LOGIN_SUCCEEDED,
  LoginFailureSpikeEvent,
  LoginSucceededEvent,
  NEW_DEVICE_LOOKBACK_DAYS,
  OWNER_ALERT_THRESHOLD,
} from '../authentication/security-events';

export const SECURITY_NOTIFICATION_TYPE = 'security';
const DAY_MS = 86_400_000;

/** "Chrome 130 on Windows NT 10.0" → "chrome on windows nt" — versions dropped. */
export function deviceSignature(deviceInfo: string | null | undefined): string {
  return String(deviceInfo ?? 'unknown device')
    .replace(/[\d._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** "119.15.154.137" → "119.15.x.x"; IPv6 keeps its first two groups. Shown to the user only. */
export function coarseIp(ip: string | null | undefined): string {
  if (!ip) return 'an unknown network';
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.split('.').slice(0, 2).join('.') + '.x.x';
  return ip.split(':').slice(0, 2).join(':') + ':…';
}

@Injectable()
export class SecurityNotificationsListener {
  private readonly logger = new Logger('SecurityNotifications');

  constructor(
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserSession) private readonly sessions: Repository<UserSession>,
  ) {}

  // ─── New device ──────────────────────────────────────────────

  @OnEvent(AUTH_LOGIN_SUCCEEDED, { async: true })
  async onLoginSucceeded(event: LoginSucceededEvent): Promise<void> {
    try {
      const signature = deviceSignature(event.deviceInfo);
      const markerKey = `dev:${event.userId}:${createHash('sha256').update(signature).digest('hex').slice(0, 32)}`;

      const seenInRedis = (await this.redis.exists(markerKey)) === true;
      const known = seenInRedis || (await this.seenInSessions(event, signature));
      // Remember this device for the next 90 days whatever the outcome.
      await this.redis.setWithTtl(markerKey, '1', NEW_DEVICE_LOOKBACK_DAYS * 86_400);
      if (known) return;

      const user = await this.users.findOne({ where: { id: event.userId }, select: ['id', 'email', 'full_name'] });
      if (!user) return;
      const where = coarseIp(event.ipAddress);
      const device = event.deviceInfo || 'an unknown device';
      const message =
        `A new sign-in to your account from ${device} (network ${where}) at ${event.at.toISOString()}. ` +
        `If this was you, nothing to do. If not, change your password and use "Sign out of all devices".`;
      await this.notifications.createNotification(user.id, SECURITY_NOTIFICATION_TYPE, 'New sign-in to your account', message, {
        kind: 'new_device',
        device,
        network: where,
      });
      if (user.email) {
        await this.email
          .sendSecurityNotice(user.email, 'New sign-in to your account', [message], user.full_name)
          .catch((e: Error) => this.logger.warn(`New-device email not sent (${e.name})`));
      }
    } catch (e) {
      this.logger.warn(`New-device check failed for user ${event.userId} (${(e as Error).name}: ${(e as Error).message})`);
    }
  }

  /** An earlier session of this user, inside the lookback, with the same device signature. */
  private async seenInSessions(event: LoginSucceededEvent, signature: string): Promise<boolean> {
    const since = new Date(event.at.getTime() - NEW_DEVICE_LOOKBACK_DAYS * DAY_MS);
    const rows = await this.sessions.find({
      where: {
        user_id: event.userId,
        created_at: MoreThan(since),
        ...(event.sessionId ? { id: Not(event.sessionId) } : {}),
      },
      select: ['id', 'device_info'],
      take: 200,
    });
    return rows.some((r) => deviceSignature(r.device_info) === signature);
  }

  // ─── Failed sign-ins ─────────────────────────────────────────

  @OnEvent(AUTH_LOGIN_FAILURE_SPIKE, { async: true })
  async onFailureSpike(event: LoginFailureSpikeEvent): Promise<void> {
    try {
      await this.audit.log({
        action: 'LOGIN_FAILURE_SPIKE',
        entityType: 'auth',
        entityId: event.userId ?? 0,
        newValues: { failures: event.failures, window_minutes: 15, account_exists: event.userId !== null },
        ipAddress: event.ipAddress ?? undefined,
      });

      const target = event.userId !== null ? `account #${event.userId}` : 'a phone number that has no account';
      const adminMessage =
        `${event.failures} failed sign-in attempts for ${target} in the last 15 minutes ` +
        `(latest from network ${coarseIp(event.ipAddress)}). Nothing is locked; each failure is slowed down.`;
      const admins = await this.users.find({
        where: { role: Role.SUPER_ADMIN, status: AccountStatus.ACTIVE },
        select: ['id', 'email', 'full_name'],
      });
      for (const admin of admins) {
        await this.notifications.createNotification(admin.id, SECURITY_NOTIFICATION_TYPE, 'Repeated failed sign-ins', adminMessage, {
          kind: 'failure_spike',
          user_id: event.userId,
          failures: event.failures,
        });
        if (admin.email) {
          await this.email
            .sendSecurityNotice(admin.email, 'Repeated failed sign-ins', [adminMessage], admin.full_name)
            .catch((e: Error) => this.logger.warn(`Failure-spike email not sent (${e.name})`));
        }
      }

      if (event.userId !== null && event.failures === OWNER_ALERT_THRESHOLD) {
        const owner = await this.users.findOne({ where: { id: event.userId }, select: ['id', 'email', 'full_name'] });
        if (owner) {
          const ownerMessage =
            `There have been ${event.failures} sign-in attempts with a wrong password on your account in the last 15 minutes. ` +
            `Your account is not locked. If this was not you, consider changing your password.`;
          await this.notifications.createNotification(owner.id, SECURITY_NOTIFICATION_TYPE, 'Failed sign-in attempts on your account', ownerMessage, {
            kind: 'failure_spike_owner',
            failures: event.failures,
          });
          if (owner.email) {
            await this.email
              .sendSecurityNotice(owner.email, 'Failed sign-in attempts on your account', [ownerMessage], owner.full_name)
              .catch((e: Error) => this.logger.warn(`Owner alert email not sent (${e.name})`));
          }
        }
      }
    } catch (e) {
      this.logger.warn(`Failure-spike handling failed (${(e as Error).name}: ${(e as Error).message})`);
    }
  }
}
