/**
 * B1.5 — logout: blacklist (Redis, else memory), then revoke the
 * PostgreSQL session; never report success if that revocation failed.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuthenticationService } from '../authentication.service';
import { TokenBlacklistService } from '../../sessions/token-blacklist.service';
import { SessionRevocationReason } from '../../sessions/session.constants';
import { FakeRedis, memoryCache } from '../../common/tests/redis-auth-fakes';

const USER_ID = 42;
const JTI = 'jti-logout';
const SID = '7b1c5e2a-0000-4000-8000-000000000001';
const EXP = () => Math.floor(Date.now() / 1000) + 600;

function build(redis = new FakeRedis()) {
  const cache = memoryCache();
  const blacklist = new TokenBlacklistService(cache as never, redis.asService());
  const blacklistSpy = jest.spyOn(blacklist, 'blacklistToken');
  const sessionsService = { revokeSession: jest.fn().mockResolvedValue(undefined) };
  const usersService = { updateRefreshToken: jest.fn().mockResolvedValue(undefined) };

  const service = new AuthenticationService(
    usersService as never,
    { hashpassword: jest.fn(), comparePassword: jest.fn() } as never,
    { signAsync: jest.fn(), verifyAsync: jest.fn() } as never,
    { get: jest.fn() } as never,
    { sendWelcomeEmail: jest.fn() } as never,
    { emit: jest.fn() } as never,
    sessionsService as never,
    blacklist,
    { setOwnPassword: jest.fn() } as never,
  );
  return { service, redis, cache, blacklistSpy, sessionsService, usersService };
}

describe('logout', () => {
  it('Redis up: blacklists in Redis, revokes the session, then reports success', async () => {
    const t = build();

    await expect(t.service.logout(USER_ID, JTI, SID, EXP())).resolves.toEqual({
      message: 'Logged out successfully',
    });

    expect(t.redis.store.has(`bl:${JTI}`)).toBe(true);
    expect(t.sessionsService.revokeSession).toHaveBeenCalledWith(SID, SessionRevocationReason.USER_LOGOUT);
    // Blacklist first, then the session.
    expect(t.blacklistSpy.mock.invocationCallOrder[0]).toBeLessThan(
      t.sessionsService.revokeSession.mock.invocationCallOrder[0],
    );
  });

  it.each(['down', 'oom'] as const)(
    'Redis %s: falls back to memory and STILL revokes the PostgreSQL session',
    async (mode) => {
      const redis = new FakeRedis();
      redis.mode = mode;
      const t = build(redis);

      await expect(t.service.logout(USER_ID, JTI, SID, EXP())).resolves.toEqual({
        message: 'Logged out successfully',
      });

      expect(t.redis.store.has(`bl:${JTI}`)).toBe(false);
      expect(t.cache.map.has(`bl:${JTI}`)).toBe(true);
      await expect(t.blacklistSpy.mock.results[0].value).resolves.toEqual({ shared: false });
      expect(t.sessionsService.revokeSession).toHaveBeenCalledWith(SID, SessionRevocationReason.USER_LOGOUT);
    },
  );

  it('PostgreSQL revocation failure: logout does NOT report success', async () => {
    const t = build();
    t.sessionsService.revokeSession.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(t.service.logout(USER_ID, JTI, SID, EXP())).rejects.toBeInstanceOf(ServiceUnavailableException);
    // Nothing after the failed revocation ran as if logout had worked.
    expect(t.usersService.updateRefreshToken).not.toHaveBeenCalled();
  });

  it('the failure message reveals nothing internal', async () => {
    const t = build();
    t.sessionsService.revokeSession.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));

    const err = (await t.service.logout(USER_ID, JTI, SID, EXP()).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain('ECONNREFUSED');
    expect(err.message).not.toContain(SID);
  });

  it.each(['down', 'oom'] as const)(
    'Redis %s AND PostgreSQL failing: still no success response',
    async (mode) => {
      const redis = new FakeRedis();
      redis.mode = mode;
      const t = build(redis);
      t.sessionsService.revokeSession.mockRejectedValue(new Error('db down'));

      await expect(t.service.logout(USER_ID, JTI, SID, EXP())).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );

  it('a session row that no longer exists is nothing to revoke: success', async () => {
    const t = build();
    t.sessionsService.revokeSession.mockRejectedValue(new NotFoundException(`Session ${SID} not found`));

    await expect(t.service.logout(USER_ID, JTI, SID, EXP())).resolves.toEqual({
      message: 'Logged out successfully',
    });
  });

  it('a legacy token without sid: blacklist only, no session to revoke (limitation until B2)', async () => {
    const t = build();

    await t.service.logout(USER_ID, JTI, undefined, EXP());

    expect(t.redis.store.has(`bl:${JTI}`)).toBe(true);
    expect(t.sessionsService.revokeSession).not.toHaveBeenCalled();
  });
});
