/**
 * B5 — logout-all, change-password and /auth/me (AuthenticationService).
 *
 * Doubled collaborators; tokens are "signed" by a fake that base64-encodes
 * the payload so the re-issued session can be inspected.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { BadRequestException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AuthenticationService } from '../authentication.service';
import { SessionRevocationReason } from '../../sessions/session.constants';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const USER_ID = 7;
const PHONE = '01700000007';
const NOW = () => Math.floor(Date.now() / 1000);
const claims = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());

function user(over: Partial<{ id: number; role: Role; status: AccountStatus }> = {}) {
  return {
    id: USER_ID,
    phone: PHONE,
    full_name: 'K',
    email: 'k@example.com',
    password: 'stored-hash',
    role: Role.USER,
    status: AccountStatus.ACTIVE,
    refresh_token: 'legacy',
    password_reset_token: 'x',
    address: 'Dhaka',
    ...over,
  };
}

function build() {
  const calls: string[] = [];
  const usersService = {
    findById: jest.fn().mockResolvedValue(user()),
    findByPhone: jest.fn().mockResolvedValue(user()),
    updateRefreshToken: jest.fn().mockResolvedValue(undefined),
  };
  const sessionsService = {
    revokeAllUserSessions: jest.fn(async (_id: number, reason: string) => (calls.push(`revokeAll:${reason}`), 3)),
    revokeSession: jest.fn().mockResolvedValue(undefined),
    createSession: jest.fn(async () => void calls.push('createSession')),
  };
  const hashing = {
    comparePassword: jest.fn().mockResolvedValue(true),
    hashpassword: jest.fn().mockResolvedValue('new-hash'),
  };
  const blacklist = { blacklistToken: jest.fn(async () => void calls.push('blacklist')) };
  const accountRecovery = { setOwnPassword: jest.fn(async () => void calls.push('setOwnPassword')) };
  const env: Record<string, string> = { JWT_SECRET: 'a', JWT_REFRESH_SECRET: 'r' };
  const service = new AuthenticationService(
    usersService as never,
    hashing as never,
    {
      signAsync: jest.fn((p: object, o: { secret: string }) =>
        Promise.resolve(`${o.secret}.${Buffer.from(JSON.stringify(p)).toString('base64url')}.s`),
      ),
    } as never,
    { get: (k: string) => env[k] } as never,
    { sendWelcomeEmail: jest.fn() } as never,
    { emit: jest.fn() } as never,
    sessionsService as never,
    blacklist as never,
    accountRecovery as never,
  );
  return { service, usersService, sessionsService, hashing, blacklist, accountRecovery, calls };
}

const DTO = { current_password: 'OldPass1!', new_password: 'NewPass2!' };

// ═══════════════════════════════════════════════════════════════
describe('logoutAll (07 §3.2)', () => {
  it('revokes every session with USER_LOGOUT_ALL and blacklists the calling access token for its remaining life', async () => {
    const t = build();
    const exp = NOW() + 300;
    const res = await t.service.logoutAll(USER_ID, 'jti-a', exp);

    expect(t.sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(USER_ID, SessionRevocationReason.USER_LOGOUT_ALL);
    const [jti, ttl] = t.blacklist.blacklistToken.mock.calls[0] as unknown as [string, number];
    expect(jti).toBe('jti-a');
    expect(ttl).toBeGreaterThan(295);
    expect(ttl).toBeLessThanOrEqual(300);
    expect(res).toEqual({ message: 'Logged out of all devices', revoked: 3 });
    expect(t.usersService.updateRefreshToken).toHaveBeenCalledWith(USER_ID, null);
  });

  it('never reports success when PostgreSQL could not revoke → 503', async () => {
    const t = build();
    t.sessionsService.revokeAllUserSessions.mockRejectedValueOnce(new Error('db down'));
    await expect(t.service.logoutAll(USER_ID, 'j', NOW() + 60)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.usersService.updateRefreshToken).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
describe('changePassword (07 §3.3)', () => {
  const run = (t: ReturnType<typeof build>, dto = DTO) => t.service.changePassword(USER_ID, 'jti-a', NOW() + 300, dto, 'Chrome on Windows', '10.0.0.1');

  it('checks the current password against the stored hash read with the password column', async () => {
    const t = build();
    await run(t);
    expect(t.usersService.findByPhone).toHaveBeenCalledWith(PHONE);
    expect(t.hashing.comparePassword).toHaveBeenCalledWith('OldPass1!', 'stored-hash');
  });

  it('wrong current password → 400 (not 401), and nothing is changed or revoked', async () => {
    const t = build();
    t.hashing.comparePassword.mockResolvedValue(false);
    const err = await run(t).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err).not.toBeInstanceOf(UnauthorizedException);
    expect(t.accountRecovery.setOwnPassword).not.toHaveBeenCalled();
    expect(t.sessionsService.revokeAllUserSessions).not.toHaveBeenCalled();
  });

  it('a new password equal to the current one → 400, nothing changed', async () => {
    const t = build();
    await expect(run(t, { current_password: 'Same1!', new_password: 'Same1!' })).rejects.toBeInstanceOf(BadRequestException);
    expect(t.accountRecovery.setOwnPassword).not.toHaveBeenCalled();
  });

  it('suspended account → 403, nothing changed', async () => {
    const t = build();
    t.usersService.findByPhone.mockResolvedValue(user({ status: AccountStatus.SUSPENDED }));
    await expect(run(t)).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.accountRecovery.setOwnPassword).not.toHaveBeenCalled();
  });

  it('a phone now belonging to a different id → 401', async () => {
    const t = build();
    t.usersService.findByPhone.mockResolvedValue(user({ id: 999 }));
    await expect(run(t)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('order: revoke (PASSWORD_CHANGED) → write hash + clear flag → revoke again → blacklist → open the new session', async () => {
    const t = build();
    await run(t);
    expect(t.calls).toEqual([
      `revokeAll:${SessionRevocationReason.PASSWORD_CHANGED}`,
      'setOwnPassword', // hash written and must_change_password cleared in one UPDATE
      `revokeAll:${SessionRevocationReason.PASSWORD_CHANGED}`,
      'blacklist',
      'createSession',
    ]);
    expect(t.accountRecovery.setOwnPassword).toHaveBeenCalledWith(USER_ID, 'new-hash');
    expect(t.hashing.hashpassword).toHaveBeenCalledWith('NewPass2!');
  });

  it('the current device is re-issued: a fresh session with new tokens, device info and IP kept', async () => {
    const t = build();
    const res = await run(t);
    const created = (t.sessionsService.createSession.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(created).toMatchObject({ userId: USER_ID, deviceInfo: 'Chrome on Windows', ipAddress: '10.0.0.1' });
    expect(claims(res.access_token)).toMatchObject({ sub: USER_ID, sid: created.sessionId, typ: 'access' });
    expect(claims(res.refresh_token)).toMatchObject({ sid: created.sessionId, typ: 'refresh' });
    expect(res.message).toBe('Password changed successfully');
  });

  it('if sessions cannot be revoked first → 503 and the password is NOT changed', async () => {
    const t = build();
    t.sessionsService.revokeAllUserSessions.mockRejectedValueOnce(new Error('db down'));
    await expect(run(t)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.accountRecovery.setOwnPassword).not.toHaveBeenCalled();
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
  });

  it('the response never contains a password or hash', async () => {
    const t = build();
    const json = JSON.stringify(await run(t));
    for (const s of ['OldPass1!', 'NewPass2!', 'new-hash', 'stored-hash']) expect(json).not.toContain(s);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('me (GET /auth/me)', () => {
  it('returns only id, full_name, phone, email, role, status', async () => {
    const t = build();
    expect(Object.keys(await t.service.me(USER_ID)).sort()).toEqual(['email', 'full_name', 'id', 'phone', 'role', 'status']);
  });

  it('role comes from the database, whatever the token says', async () => {
    const t = build();
    t.usersService.findById.mockResolvedValue(user({ role: Role.MANAGER }));
    expect((await t.service.me(USER_ID)).role).toBe(Role.MANAGER);
    expect(t.usersService.findById).toHaveBeenCalledWith(USER_ID);
  });

  it.each([AccountStatus.SUSPENDED, AccountStatus.INACTIVE])('%s account → 401', async (status) => {
    const t = build();
    t.usersService.findById.mockResolvedValue(user({ status }));
    await expect(t.service.me(USER_ID)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('unknown user → 401, not 404', async () => {
    const t = build();
    t.usersService.findById.mockRejectedValue(new Error('User with ID 7 not found'));
    await expect(t.service.me(USER_ID)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('resetPassword (e-mail token) — B5b', () => {
  it('writes through setOwnPassword, so must_change_password is cleared as well', async () => {
    const t = build();
    (t.usersService as Record<string, jest.Mock>).findByEmail = jest.fn().mockResolvedValue({
      ...user(),
      password_reset_token: 'hashed-token',
      password_reset_expires: new Date(Date.now() + 60_000),
    });
    await t.service.resetPassword({ email: 'k@example.com', token: 't', new_password: 'Fresh1!' } as never);
    expect(t.accountRecovery.setOwnPassword).toHaveBeenCalledWith(USER_ID, 'new-hash');
    expect(t.sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(USER_ID, SessionRevocationReason.PASSWORD_RESET);
  });
});
