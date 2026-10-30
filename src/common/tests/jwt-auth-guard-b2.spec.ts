/**
 * B2 — JwtAuthGuard enforces the token shape: access type only, and
 * legacy formats (no sid / no typ) only until LEGACY_TOKEN_SUNSET_AT.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { Role } from '../enums/role.enum';
import { TOKEN_FORMAT_RETIRED } from '../../authentication/token-policy';

const SID = '7b1c5e2a-0000-4000-8000-000000000001';
const PAST = '2020-01-01T00:00:00Z';
const FUTURE = '2099-01-01T00:00:00Z';

function guardWith(payload: Record<string, unknown>, sunsetAt?: string) {
  const sessions = { isSessionActive: jest.fn().mockResolvedValue(true) };
  const guard = new JwtAuthGuard(
    { verifyAsync: jest.fn().mockResolvedValue({ sub: 1, phone: '01700000001', role: Role.USER, ...payload }) } as never,
    { getAllAndOverride: () => false } as never,
    { get: (k: string) => (k === 'JWT_SECRET' ? 'access-secret' : k === 'LEGACY_TOKEN_SUNSET_AT' ? sunsetAt : undefined) } as never,
    { isBlacklisted: jest.fn().mockResolvedValue(false) } as never,
    sessions as never,
  );
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer t' } }) }),
  } as unknown as ExecutionContext;
  return { run: () => guard.canActivate(ctx), sessions };
}

const modern = { jti: 'j', sid: SID, typ: 'access', ver: 1 };

describe('JwtAuthGuard — B2 token shape', () => {
  it.each([[undefined], [FUTURE], [PAST]])('a modern access token passes (sunset %p)', async (sunset) => {
    await expect(guardWith(modern, sunset).run()).resolves.toBe(true);
  });

  it.each([[undefined], [PAST]])('a refresh-typed token is refused (sunset %p)', async (sunset) => {
    await expect(guardWith({ ...modern, typ: 'refresh' }, sunset).run()).rejects.toThrow('Invalid token type');
  });

  it('a pre-B2 token (sid, no typ) passes before the sunset — nobody is logged out on deploy', async () => {
    await expect(guardWith({ jti: 'j', sid: SID }, FUTURE).run()).resolves.toBe(true);
    await expect(guardWith({ jti: 'j', sid: SID }).run()).resolves.toBe(true);
  });

  it('…and is refused after it', async () => {
    const t = guardWith({ jti: 'j', sid: SID }, PAST);
    await expect(t.run()).rejects.toThrow(TOKEN_FORMAT_RETIRED);
    expect(t.sessions.isSessionActive).not.toHaveBeenCalled();
  });

  it('a sid-less legacy token passes before the sunset and is refused after it', async () => {
    await expect(guardWith({ jti: 'j' }, FUTURE).run()).resolves.toBe(true);
    await expect(guardWith({ jti: 'j' }, PAST).run()).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('the session check still runs for every modern token', async () => {
    const t = guardWith(modern, PAST);
    await t.run();
    expect(t.sessions.isSessionActive).toHaveBeenCalledWith(SID);
  });
});
