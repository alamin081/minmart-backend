/**
 * B5b — admin-assisted reset, must_change_password, and its guard.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { ExecutionContext, ForbiddenException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountRecoveryService, ADMIN_PASSWORD_RESET, generateTemporaryPassword } from '../account-recovery.service';
import { SessionRevocationReason } from '../../sessions/session.constants';
import { Role } from '../../common/enums/role.enum';
import {
  ALLOW_PENDING_PASSWORD_CHANGE,
  MustChangePasswordGuard,
  PASSWORD_CHANGE_REQUIRED,
} from '../../common/guards/must-change-password.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { AuthenticationController } from '../authentication.controller';
import { SessionsController } from '../../sessions/sessions.controller';
import { AdminPasswordResetController } from '../admin-password-reset.controller';

const ADMIN = 1;
const TARGET = 2;

/** Repository double: findOne result + a query builder that records set() and where(). */
function build(target: Record<string, unknown> | null = { id: TARGET, role: Role.USER, status: 'active' }) {
  const calls: string[] = [];
  const updates: Array<{ set: Record<string, unknown>; where: unknown }> = [];
  const qb = {
    update: () => qb,
    set: (v: Record<string, unknown>) => ((qb._set = v), qb),
    where: (_c: string, p: unknown) => ((qb._where = p), qb),
    execute: async () => (calls.push('update'), updates.push({ set: qb._set, where: qb._where }), { affected: 1 }),
    _set: {} as Record<string, unknown>,
    _where: undefined as unknown,
  };
  const repo = { findOne: jest.fn().mockResolvedValue(target), createQueryBuilder: () => qb };
  const hashing = { hashpassword: jest.fn(async (p: string) => `hash(${p.length})`) };
  const sessions = { revokeAllUserSessions: jest.fn(async (_id: number, r: string) => (calls.push(`revoke:${r}`), 2)) };
  const audit = { log: jest.fn(async () => void calls.push('audit')) };
  const service = new AccountRecoveryService(repo as never, hashing as never, sessions as never, audit as never);
  return { service, repo, hashing, sessions, audit, updates, calls };
}

// ═══════════════════════════════════════════════════════════════
describe('generateTemporaryPassword', () => {
  it('16 base64url characters (96 random bits), different every time, within the 6–50 password rule', () => {
    const seen = new Set(Array.from({ length: 200 }, generateTemporaryPassword));
    expect(seen.size).toBe(200);
    for (const p of seen) expect(p).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });
});

describe('AccountRecoveryService.adminResetPassword', () => {
  it('refuses to reset your own account — use change-password (403, nothing written)', async () => {
    const t = build();
    await expect(t.service.adminResetPassword(ADMIN, ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.updates).toEqual([]);
    expect(t.sessions.revokeAllUserSessions).not.toHaveBeenCalled();
    expect(t.audit.log).not.toHaveBeenCalled();
  });

  it('unknown user → 404, nothing written', async () => {
    const t = build(null);
    await expect(t.service.adminResetPassword(ADMIN, 99)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.updates).toEqual([]);
  });

  it('another SUPER_ADMIN may be reset, and it is audited', async () => {
    const t = build({ id: TARGET, role: Role.SUPER_ADMIN, status: 'active' });
    await t.service.adminResetPassword(ADMIN, TARGET, '10.0.0.9');
    expect(t.audit.log).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ target_role: Role.SUPER_ADMIN }) }));
  });

  it('order: revoke (PASSWORD_RESET) → write → revoke again → audit', async () => {
    const t = build();
    await t.service.adminResetPassword(ADMIN, TARGET);
    expect(t.calls).toEqual([
      `revoke:${SessionRevocationReason.PASSWORD_RESET}`,
      'update',
      `revoke:${SessionRevocationReason.PASSWORD_RESET}`,
      'audit',
    ]);
  });

  it('stores only the hash; sets must_change_password; voids the reset token', async () => {
    const t = build();
    const res = await t.service.adminResetPassword(ADMIN, TARGET);
    const { set, where } = t.updates[0];
    expect(where).toEqual({ id: TARGET });
    expect(set.password).toBe(`hash(${res.temporary_password.length})`);
    expect(set.password).not.toContain(res.temporary_password);
    expect(set.must_change_password).toBe(true);
    for (const col of ['password_reset_token', 'password_reset_expires']) {
      expect((set[col] as () => string)()).toBe('NULL');
    }
    // B8 (AUTH-3): users.refresh_token is dropped; nothing may write it.
    expect(set).not.toHaveProperty('refresh_token');
    expect(t.hashing.hashpassword).toHaveBeenCalledWith(res.temporary_password);
  });

  it('the temporary password is in the response once, and in no audit row or log line', async () => {
    const t = build();
    const logged: string[] = [];
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation((...a: unknown[]) => void logged.push(JSON.stringify(a))),
    );
    const res = await t.service.adminResetPassword(ADMIN, TARGET, '10.0.0.9');
    spies.forEach((s) => s.mockRestore());

    expect(res).toMatchObject({ user_id: TARGET, must_change_password: true, temporary_password: expect.any(String) });
    expect(JSON.stringify(res).split(res.temporary_password).length - 1).toBe(1);
    expect(JSON.stringify(t.audit.log.mock.calls)).not.toContain(res.temporary_password);
    expect(logged.join('\n')).not.toContain(res.temporary_password);
    expect(logged.join('\n')).toContain(`user ${TARGET} by admin ${ADMIN}`);
  });

  it('audit row: actor, target, action, IP — and no password field at all', async () => {
    const t = build();
    await t.service.adminResetPassword(ADMIN, TARGET, '10.0.0.9');
    const [row] = t.audit.log.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(row).toMatchObject({ userId: ADMIN, action: ADMIN_PASSWORD_RESET, entityType: 'user', entityId: TARGET, ipAddress: '10.0.0.9' });
    expect(JSON.stringify(row)).not.toMatch(/"password"|temporary/i);
  });

  it('if sessions cannot be revoked first → 503 and nothing is written or audited', async () => {
    const t = build();
    t.sessions.revokeAllUserSessions.mockRejectedValueOnce(new Error('db down'));
    await expect(t.service.adminResetPassword(ADMIN, TARGET)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.updates).toEqual([]);
    expect(t.audit.log).not.toHaveBeenCalled();
  });
});

describe('AccountRecoveryService — flag', () => {
  it.each([[true, true], [false, false]])('mustChangePassword reads the column (%p → %p)', async (stored, expected) => {
    const t = build({ id: TARGET, must_change_password: stored });
    expect(await t.service.mustChangePassword(TARGET)).toBe(expected);
    expect(t.repo.findOne).toHaveBeenCalledWith({ where: { id: TARGET }, select: ['id', 'must_change_password'] });
  });

  it('mustChangePassword: unknown user → false (JwtAuthGuard decides about the session)', async () => {
    expect(await build(null).service.mustChangePassword(9)).toBe(false);
  });

  it('setOwnPassword writes the hash and CLEARS the flag in one UPDATE', async () => {
    const t = build();
    await t.service.setOwnPassword(TARGET, 'h');
    expect(t.updates).toHaveLength(1);
    expect(t.updates[0].set).toMatchObject({ password: 'h', must_change_password: false });
    expect(t.updates[0].where).toEqual({ id: TARGET });
  });
});

// ═══════════════════════════════════════════════════════════════
describe('MustChangePasswordGuard', () => {
  function ctx(opts: { type?: string; user?: { sub: number }; isPublic?: boolean; allowed?: boolean } = {}) {
    const reflector = {
      getAllAndOverride: (key: string) => (key === IS_PUBLIC_KEY ? !!opts.isPublic : key === ALLOW_PENDING_PASSWORD_CHANGE ? !!opts.allowed : undefined),
    } as unknown as Reflector;
    const recovery = { mustChangePassword: jest.fn().mockResolvedValue(true) };
    const guard = new MustChangePasswordGuard(reflector, recovery as never);
    const context = {
      getType: () => opts.type ?? 'http',
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ user: opts.user }) }),
    } as unknown as ExecutionContext;
    return { run: () => guard.canActivate(context), recovery };
  }

  it('flagged user on an ordinary route → 403 PASSWORD_CHANGE_REQUIRED', async () => {
    await expect(ctx({ user: { sub: 2 } }).run()).rejects.toThrow(new ForbiddenException(PASSWORD_CHANGE_REQUIRED));
  });

  it('flag false → allowed', async () => {
    const t = ctx({ user: { sub: 2 } });
    t.recovery.mustChangePassword.mockResolvedValue(false);
    await expect(t.run()).resolves.toBe(true);
  });

  it('@Public routes (refresh, login, payment callbacks) are never checked — no DB read', async () => {
    const t = ctx({ user: { sub: 2 }, isPublic: true });
    await expect(t.run()).resolves.toBe(true);
    expect(t.recovery.mustChangePassword).not.toHaveBeenCalled();
  });

  it('allow-listed routes pass without a DB read', async () => {
    const t = ctx({ user: { sub: 2 }, allowed: true });
    await expect(t.run()).resolves.toBe(true);
    expect(t.recovery.mustChangePassword).not.toHaveBeenCalled();
  });

  it('no authenticated user → nothing to check', async () => {
    const t = ctx();
    await expect(t.run()).resolves.toBe(true);
    expect(t.recovery.mustChangePassword).not.toHaveBeenCalled();
  });

  it('a database failure is 503, never a silent pass', async () => {
    const t = ctx({ user: { sub: 2 } });
    t.recovery.mustChangePassword.mockRejectedValue(new Error('db down'));
    await expect(t.run()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('allow-list is exactly the five approved handlers', () => {
  it('change-password, logout, logout-all, me, GET /sessions/my — and nothing else', () => {
    const marked: string[] = [];
    for (const ctrl of [AuthenticationController, SessionsController, AdminPasswordResetController]) {
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const fn = (ctrl.prototype as unknown as Record<string, unknown>)[name];
        if (typeof fn === 'function' && Reflect.getMetadata(ALLOW_PENDING_PASSWORD_CHANGE, fn)) marked.push(`${ctrl.name}.${name}`);
      }
      expect(Reflect.getMetadata(ALLOW_PENDING_PASSWORD_CHANGE, ctrl)).toBeUndefined();
    }
    expect(marked.sort()).toEqual([
      'AuthenticationController.changePassword',
      'AuthenticationController.logout',
      'AuthenticationController.logoutAll',
      'AuthenticationController.me',
      'SessionsController.getMySessions',
    ]);
  });

  it('refresh is @Public, so a flagged user can always refresh', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, AuthenticationController.prototype.refreshTokens)).toBe(true);
  });

  it('the admin reset route is SUPER_ADMIN-only and no-store', () => {
    const handler = AdminPasswordResetController.prototype.resetPassword;
    expect(Reflect.getMetadata('roles', handler)).toEqual([Role.SUPER_ADMIN]);
    const headers = (Reflect.getMetadata('__headers__', handler) as Array<{ name: string; value: string }>) ?? [];
    expect(headers).toEqual(expect.arrayContaining([{ name: 'Cache-Control', value: 'no-store' }]));
  });
});
