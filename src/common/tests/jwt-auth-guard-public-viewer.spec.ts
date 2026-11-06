/**
 * T0 — on a @Public() route JwtAuthGuard recognises a valid access token
 * (so responses can be shaped for staff) but never refuses the request:
 * a missing, invalid, revoked or wrong-type token leaves the caller
 * anonymous. Protected routes behave exactly as before.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { Role } from '../enums/role.enum';

const SID = '7b1c5e2a-0000-4000-8000-000000000001';
const STAFF = { sub: 9, phone: '01700000009', role: Role.ADMIN, jti: 'j', sid: SID, typ: 'access', ver: 1 };

interface Setup {
  isPublic: boolean;
  authorization?: string;
  verify?: () => Promise<unknown>;
  blacklisted?: boolean;
  sessionActive?: boolean;
}

function run(s: Setup) {
  const request: { headers: Record<string, string>; user?: unknown } = {
    headers: s.authorization ? { authorization: s.authorization } : {},
  };
  const jwt = { verifyAsync: jest.fn(s.verify ?? (() => Promise.resolve(STAFF))) };
  const sessions = { isSessionActive: jest.fn().mockResolvedValue(s.sessionActive ?? true) };
  const guard = new JwtAuthGuard(
    jwt as never,
    { getAllAndOverride: () => s.isPublic } as never,
    { get: (k: string) => (k === 'JWT_SECRET' ? 'access-secret' : undefined) } as never,
    { isBlacklisted: jest.fn().mockResolvedValue(s.blacklisted ?? false) } as never,
    sessions as never,
  );
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { result: guard.canActivate(ctx), request, jwt, sessions };
}

describe('JwtAuthGuard — public routes (T0)', () => {
  it('without a token: allowed, anonymous, nothing verified', async () => {
    const t = run({ isPublic: true });
    await expect(t.result).resolves.toBe(true);
    expect(t.request.user).toBeUndefined();
    expect(t.jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('with a valid token: allowed and the caller is attached', async () => {
    const t = run({ isPublic: true, authorization: 'Bearer good' });
    await expect(t.result).resolves.toBe(true);
    expect(t.request.user).toEqual(STAFF);
    expect(t.sessions.isSessionActive).toHaveBeenCalledWith(SID);
  });

  it.each<[string, Partial<Setup>]>([
    ['an invalid or expired token', { verify: () => Promise.reject(new Error('jwt expired')) }],
    ['a refresh-typed token', { verify: () => Promise.resolve({ ...STAFF, typ: 'refresh' }) }],
    ['a blacklisted token', { blacklisted: true }],
    ['a revoked session', { sessionActive: false }],
  ])('with %s: allowed, but anonymous (never 401)', async (_label, extra) => {
    const t = run({ isPublic: true, authorization: 'Bearer bad', ...extra });
    await expect(t.result).resolves.toBe(true);
    expect(t.request.user).toBeUndefined();
  });

  it('a non-Bearer Authorization header is ignored', async () => {
    const t = run({ isPublic: true, authorization: 'Basic abc' });
    await expect(t.result).resolves.toBe(true);
    expect(t.jwt.verifyAsync).not.toHaveBeenCalled();
  });
});

describe('JwtAuthGuard — protected routes are unchanged (T0)', () => {
  it('without a token: 401', async () => {
    await expect(run({ isPublic: false }).result).rejects.toThrow('Authentication token is required');
  });

  it('with an invalid token: 401', async () => {
    const t = run({ isPublic: false, authorization: 'Bearer bad', verify: () => Promise.reject(new Error('x')) });
    await expect(t.result).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('with a revoked session: 401', async () => {
    const t = run({ isPublic: false, authorization: 'Bearer x', sessionActive: false });
    await expect(t.result).rejects.toThrow('Session has been revoked');
  });

  it('with a valid token: the caller is attached', async () => {
    const t = run({ isPublic: false, authorization: 'Bearer good' });
    await expect(t.result).resolves.toBe(true);
    expect(t.request.user).toEqual(STAFF);
  });
});
