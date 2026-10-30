/**
 * ============================================================
 * B7b-2 — SecurityNotificationsListener
 * ============================================================
 *
 * New device: Redis marker OR an earlier session with the same
 * version-less signature = known; otherwise an in-app notice (+ email if
 * the user has one). Failure spike: audit + every active SUPER_ADMIN;
 * the owner only at 25. Handlers swallow every error.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));
// Token-only stubs (the real modules pull in ESM deps / the mailer).
jest.mock('../notifications.service', () => ({ NotificationsService: class NotificationsService {} }));
jest.mock('../../email/email.service', () => ({ EmailService: class EmailService {} }));
jest.mock('../../audit/audit.service', () => ({ AuditService: class AuditService {} }));

import { Logger } from '@nestjs/common';
import {
  SECURITY_NOTIFICATION_TYPE,
  SecurityNotificationsListener,
  coarseIp,
  deviceSignature,
} from '../security-notifications.listener';
import { LoginFailureSpikeEvent, LoginSucceededEvent, NEW_DEVICE_LOOKBACK_DAYS } from '../../authentication/security-events';
import { Role } from '../../common/enums/role.enum';
import { AccountStatus } from '../../common/enums/account-status.enum';


const NOW = new Date('2026-10-30T10:00:00Z');

function build(opts: { redisSeen?: boolean | null; sessionDevices?: string[]; email?: string | null; admins?: Array<{ id: number; email: string | null }> } = {}) {
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  const email = { sendSecurityNotice: jest.fn().mockResolvedValue(undefined) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const redis = { exists: jest.fn().mockResolvedValue(opts.redisSeen ?? false), setWithTtl: jest.fn().mockResolvedValue(true) };
  const users = {
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => ({ id: where.id, email: opts.email ?? null, full_name: 'QA <b>' })),
    find: jest.fn().mockResolvedValue((opts.admins ?? [{ id: 1, email: null }]).map((a) => ({ ...a, full_name: 'Admin' }))),
  };
  const sessions = { find: jest.fn().mockResolvedValue((opts.sessionDevices ?? []).map((d, i) => ({ id: `old-${i}`, device_info: d }))) };
  const listener = new SecurityNotificationsListener(
    notifications as never, email as never, audit as never, redis as never, users as never, sessions as never,
  );
  return { listener, notifications, email, audit, redis, users, sessions };
}

const login = (over: Partial<LoginSucceededEvent> = {}): LoginSucceededEvent => ({
  userId: 33, sessionId: 'sess-new', deviceInfo: 'Chrome 130.0 on Windows NT 10.0 (desktop)', ipAddress: '119.15.154.137', at: NOW, ...over,
});
const spike = (over: Partial<LoginFailureSpikeEvent> = {}): LoginFailureSpikeEvent => ({
  userId: 33, failures: 10, ipAddress: '203.0.113.66', at: NOW, ...over,
});

beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

// ═══════════════════════════════════════════════════════════════
describe('helpers', () => {
  it('deviceSignature drops version numbers, so a browser/OS update is not a new device', () => {
    expect(deviceSignature('Chrome 130.0.6723 on Windows NT 10.0')).toBe(deviceSignature('Chrome 131.0.1 on Windows NT 11.0'));
    expect(deviceSignature('Chrome 130 on Windows')).not.toBe(deviceSignature('Firefox 130 on Windows'));
    expect(deviceSignature('Chrome on Android_14 (mobile)')).not.toBe(deviceSignature('Chrome on Android (desktop)'));
    expect(deviceSignature(null)).toBe('unknown device');
  });

  it('coarseIp hides the host part', () => {
    expect(coarseIp('119.15.154.137')).toBe('119.15.x.x');
    expect(coarseIp('::ffff:10.1.2.3')).toBe('10.1.x.x');
    expect(coarseIp('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8:…');
    expect(coarseIp(null)).toBe('an unknown network');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('new device', () => {
  it('first sign-in from a device → one in-app "security" notice; full IP never shown', async () => {
    const t = build();
    await t.listener.onLoginSucceeded(login());
    expect(t.notifications.createNotification).toHaveBeenCalledTimes(1);
    const [uid, type, title, message, data] = t.notifications.createNotification.mock.calls[0];
    expect([uid, type, title]).toEqual([33, SECURITY_NOTIFICATION_TYPE, 'New sign-in to your account']);
    expect(message).toContain('119.15.x.x');
    expect(JSON.stringify([message, data])).not.toContain('154.137');
    expect(t.email.sendSecurityNotice).not.toHaveBeenCalled(); // no email on file
  });

  it('with an email on file, an email is sent as well', async () => {
    const t = build({ email: 'qa@example.test' });
    await t.listener.onLoginSucceeded(login());
    expect(t.email.sendSecurityNotice).toHaveBeenCalledWith('qa@example.test', 'New sign-in to your account', [expect.any(String)], 'QA <b>');
  });

  it('a Redis marker for this device → known, no notice', async () => {
    const t = build({ redisSeen: true });
    await t.listener.onLoginSucceeded(login());
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
  });

  it('an earlier session from the same browser at another version → known (no alert on updates)', async () => {
    const t = build({ sessionDevices: ['Chrome 129.0 on Windows NT 10.0 (desktop)'] });
    await t.listener.onLoginSucceeded(login());
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
  });

  it('the session lookup excludes the session just created and stays inside the 90-day window', async () => {
    const t = build();
    await t.listener.onLoginSucceeded(login());
    const where = t.sessions.find.mock.calls[0][0].where;
    expect(where.user_id).toBe(33);
    expect(where.id).toMatchObject({ _type: 'not', _value: 'sess-new' });
    expect(where.created_at).toMatchObject({ _type: 'moreThan' });
    expect(NOW.getTime() - where.created_at._value.getTime()).toBe(NEW_DEVICE_LOOKBACK_DAYS * 86_400_000);
  });

  it('Redis unavailable (exists → null): the session table decides', async () => {
    const known = build({ redisSeen: null, sessionDevices: ['Chrome 1 on Windows NT 1 (desktop)'] });
    await known.listener.onLoginSucceeded(login());
    expect(known.notifications.createNotification).not.toHaveBeenCalled();

    const unknown = build({ redisSeen: null, sessionDevices: ['Firefox 1 on Linux (desktop)'] });
    await unknown.listener.onLoginSucceeded(login());
    expect(unknown.notifications.createNotification).toHaveBeenCalledTimes(1);
  });

  it('the marker is (re)set on every sign-in for 90 days; its key holds no device text or IP', async () => {
    for (const redisSeen of [true, false]) {
      const t = build({ redisSeen });
      await t.listener.onLoginSucceeded(login());
      const [key, , ttl] = t.redis.setWithTtl.mock.calls[0];
      expect(key).toMatch(/^dev:33:[0-9a-f]{32}$/);
      expect(ttl).toBe(90 * 86_400);
    }
  });

  it('same device → same marker key; a different browser → a different key', async () => {
    const keyFor = async (deviceInfo: string) => {
      const t = build();
      await t.listener.onLoginSucceeded(login({ deviceInfo }));
      return t.redis.setWithTtl.mock.calls[0][0];
    };
    expect(await keyFor('Chrome 130 on Windows')).toBe(await keyFor('Chrome 131 on Windows'));
    expect(await keyFor('Chrome 130 on Windows')).not.toBe(await keyFor('Edge 130 on Windows'));
  });

  it('every failure is swallowed (DB, notifications, email) — the handler never throws', async () => {
    const a = build();
    a.sessions.find.mockRejectedValue(new Error('db down'));
    await expect(a.listener.onLoginSucceeded(login())).resolves.toBeUndefined();

    const b = build({ email: 'qa@example.test' });
    b.email.sendSecurityNotice.mockRejectedValue(new Error('smtp down'));
    await expect(b.listener.onLoginSucceeded(login())).resolves.toBeUndefined();
    expect(b.notifications.createNotification).toHaveBeenCalled(); // in-app still delivered

    const c = build();
    c.notifications.createNotification.mockRejectedValue(new Error('insert failed'));
    await expect(c.listener.onLoginSucceeded(login())).resolves.toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════
describe('failure spike', () => {
  it('writes an audit entry: action, entity, counts — no phone number', async () => {
    const t = build();
    await t.listener.onFailureSpike(spike());
    expect(t.audit.log).toHaveBeenCalledWith({
      action: 'LOGIN_FAILURE_SPIKE',
      entityType: 'auth',
      entityId: 33,
      newValues: { failures: 10, window_minutes: 15, account_exists: true },
      ipAddress: '203.0.113.66',
    });
  });

  it('notifies every ACTIVE SUPER_ADMIN (in-app, + email when they have one)', async () => {
    const t = build({ admins: [{ id: 1, email: null }, { id: 2, email: 'root@example.test' }] });
    await t.listener.onFailureSpike(spike());
    expect(t.users.find).toHaveBeenCalledWith(expect.objectContaining({ where: { role: Role.SUPER_ADMIN, status: AccountStatus.ACTIVE } }));
    expect(t.notifications.createNotification.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    expect(t.email.sendSecurityNotice).toHaveBeenCalledTimes(1);
    expect(t.notifications.createNotification.mock.calls[0][3]).toContain('203.0.x.x');
  });

  it.each([10, 50])('at %p the owner is NOT told', async (failures) => {
    const t = build({ admins: [] });
    await t.listener.onFailureSpike(spike({ failures }));
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
  });

  it('at 25 the owner is told once, as well as the admins', async () => {
    const t = build({ admins: [{ id: 1, email: null }] });
    await t.listener.onFailureSpike(spike({ failures: 25 }));
    expect(t.notifications.createNotification.mock.calls.map((c) => [c[0], c[4].kind])).toEqual([
      [1, 'failure_spike'],
      [33, 'failure_spike_owner'],
    ]);
  });

  it('an unknown phone: entity id 0, account_exists false, admins told, no owner', async () => {
    const t = build({ admins: [{ id: 1, email: null }] });
    await t.listener.onFailureSpike(spike({ userId: null, failures: 25 }));
    expect(t.audit.log).toHaveBeenCalledWith(expect.objectContaining({ entityId: 0, newValues: expect.objectContaining({ account_exists: false }) }));
    expect(t.notifications.createNotification.mock.calls.map((c) => c[0])).toEqual([1]);
    expect(t.notifications.createNotification.mock.calls[0][3]).toContain('no account');
  });

  it('never throws (audit or DB failure)', async () => {
    const t = build();
    t.audit.log.mockRejectedValue(new Error('audit down'));
    await expect(t.listener.onFailureSpike(spike())).resolves.toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════
describe('wiring', () => {
  it('the handlers are registered for the auth events, async', () => {
    const meta = (fn: unknown) => Reflect.getMetadata('EVENT_LISTENER_METADATA', fn as object);
    const proto = SecurityNotificationsListener.prototype;
    expect(JSON.stringify(meta(proto.onLoginSucceeded))).toContain('auth.login.succeeded');
    expect(JSON.stringify(meta(proto.onFailureSpike))).toContain('auth.login.failure_spike');
    expect(JSON.stringify(meta(proto.onFailureSpike))).toContain('"async":true');
  });
});
