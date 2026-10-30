/**
 * ============================================================
 * B2 — token claims, refresh by id, legacy migration and sunset
 * ============================================================
 *
 * AuthenticationService with doubled collaborators. Tokens are "signed"
 * by a fake that base64-encodes the payload, so each test can read back
 * exactly which claims were issued.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { UnauthorizedException } from '@nestjs/common';
import { AuthenticationService } from '../authentication.service';
import { RotationOutcome } from '../../sessions/session.constants';
import { TOKEN_FORMAT_RETIRED } from '../token-policy';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const USER_ID = 42;
const PHONE = '01700000042';
const SID = '7b1c5e2a-0000-4000-8000-000000000001';
const PAST = '2020-01-01T00:00:00Z';

type Claims = Record<string, unknown>;
const fakeSign = (payload: object, opts: { secret: string }) =>
  Promise.resolve(`${opts.secret}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`);
const claims = (token: string): Claims => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

function user(over: Partial<{ role: Role; status: AccountStatus; id: number; refresh_token: string | null }> = {}) {
  return {
    id: USER_ID,
    phone: PHONE,
    full_name: 'K',
    email: null,
    password: 'pw-hash',
    role: Role.USER,
    status: AccountStatus.ACTIVE,
    refresh_token: 'bcrypt-of-legacy',
    ...over,
  };
}

function build(opts: { sunsetAt?: string; verified?: Claims } = {}) {
  const usersService = {
    findById: jest.fn().mockResolvedValue(user()),
    findByPhone: jest.fn().mockResolvedValue(user()),
    updateRefreshToken: jest.fn().mockResolvedValue(undefined),
  };
  const sessionsService = {
    createSession: jest.fn().mockResolvedValue(undefined),
    rotateSession: jest.fn().mockResolvedValue(RotationOutcome.ROTATED),
    revokeAllUserSessions: jest.fn().mockResolvedValue(0),
    revokeSession: jest.fn().mockResolvedValue(undefined),
  };
  const jwtService = {
    signAsync: jest.fn(fakeSign),
    verifyAsync: jest.fn().mockResolvedValue(opts.verified ?? { sub: USER_ID, sid: SID, typ: 'refresh', ver: 1 }),
  };
  const hashing = { hashpassword: jest.fn(), comparePassword: jest.fn().mockResolvedValue(true) };
  const env: Record<string, string | undefined> = {
    JWT_SECRET: 'access-secret',
    JWT_REFRESH_SECRET: 'refresh-secret',
    LEGACY_TOKEN_SUNSET_AT: opts.sunsetAt,
  };
  const service = new AuthenticationService(
    usersService as never,
    hashing as never,
    jwtService as never,
    { get: jest.fn((k: string) => env[k]) } as never,
    { sendWelcomeEmail: jest.fn() } as never,
    { emit: jest.fn() } as never,
    sessionsService as never,
    { blacklistToken: jest.fn() } as never,
    { setOwnPassword: jest.fn() } as never,
  );
  const warn = jest.spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn');
  return { service, usersService, sessionsService, jwtService, hashing, warn };
}

const refresh = (t: ReturnType<typeof build>) => t.service.refreshTokens({ refresh_token: 'presented' });

// ═══════════════════════════════════════════════════════════════

describe('B2 token claims (login)', () => {
  it('access and refresh tokens have DIFFERENT jti', async () => {
    const t = build();
    const res = await t.service.login({ phone: PHONE, password: 'x' } as never);

    const a = claims(res.access_token), r = claims(res.refresh_token);
    expect(a.jti).toEqual(expect.any(String));
    expect(r.jti).toEqual(expect.any(String));
    expect(a.jti).not.toEqual(r.jti);
  });

  it('each token says what it is; both carry the session id and ver 1', async () => {
    const t = build();
    const res = await t.service.login({ phone: PHONE, password: 'x' } as never);

    expect(claims(res.access_token)).toMatchObject({ typ: 'access', sid: expect.any(String), ver: 1 });
    expect(claims(res.refresh_token)).toMatchObject({ typ: 'refresh', sid: claims(res.access_token).sid, ver: 1 });
  });

  it('the refresh token carries NO phone number and NO role', async () => {
    const t = build();
    const res = await t.service.login({ phone: PHONE, password: 'x' } as never);

    const r = claims(res.refresh_token);
    expect(r).not.toHaveProperty('phone');
    expect(r).not.toHaveProperty('role');
    expect(Object.keys(r).sort()).toEqual(['exp', 'iat', 'jti', 'sid', 'sub', 'typ', 'ver'].filter((k) => k in r).sort());
    expect(claims(res.access_token)).toMatchObject({ sub: USER_ID, phone: PHONE, role: Role.USER });
  });

  it('login and signup no longer write users.refresh_token', async () => {
    const t = build();
    await t.service.login({ phone: PHONE, password: 'x' } as never);
    expect(t.usersService.updateRefreshToken).not.toHaveBeenCalled();
  });
});

describe('B2 refresh — session path', () => {
  it('looks the user up by sub, not by phone', async () => {
    const t = build();
    await refresh(t);

    expect(t.usersService.findById).toHaveBeenCalledWith(USER_ID);
    expect(t.usersService.findByPhone).not.toHaveBeenCalled();
  });

  it('the new access token takes the role from the database, not from the old token', async () => {
    const t = build();
    t.usersService.findById.mockResolvedValue(user({ role: Role.MANAGER }));

    const res = await refresh(t);

    expect('access_token' in res && claims(res.access_token).role).toBe(Role.MANAGER);
  });

  it('a refreshed pair also has separate jti and the new claim shapes', async () => {
    const t = build();
    const res = await refresh(t);
    if (!('access_token' in res)) throw new Error('expected tokens');

    expect(claims(res.access_token).jti).not.toEqual(claims(res.refresh_token).jti);
    expect(claims(res.refresh_token)).not.toHaveProperty('phone');
  });

  it('does not write users.refresh_token', async () => {
    const t = build();
    await refresh(t);
    expect(t.usersService.updateRefreshToken).not.toHaveBeenCalled();
  });

  it('an access token presented as a refresh token is refused', async () => {
    const t = build({ verified: { sub: USER_ID, sid: SID, typ: 'access' } });

    await expect(refresh(t)).rejects.toThrow('Invalid token type');
    expect(t.sessionsService.rotateSession).not.toHaveBeenCalled();
  });

  it('an unknown user id is a plain 401', async () => {
    const t = build();
    t.usersService.findById.mockRejectedValue(new Error('User with ID 42 not found'));

    await expect(refresh(t)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a pre-B2 refresh token (sid, no typ) still works before the sunset', async () => {
    const t = build({ verified: { sub: USER_ID, phone: PHONE, role: Role.USER, sid: SID, jti: 'old' } });

    await expect(refresh(t)).resolves.toMatchObject({ rotated: true });
  });

  it('…and is retired after it', async () => {
    const t = build({ verified: { sub: USER_ID, phone: PHONE, role: Role.USER, sid: SID, jti: 'old' }, sunsetAt: PAST });

    await expect(refresh(t)).rejects.toThrow(TOKEN_FORMAT_RETIRED);
    expect(t.sessionsService.rotateSession).not.toHaveBeenCalled();
  });
});

describe('B2 refresh — legacy (no sid) migration', () => {
  const legacy = { sub: USER_ID, phone: PHONE, role: Role.USER, jti: 'legacy-jti' };

  it('before the sunset: validates once, opens a REAL session, clears users.refresh_token, logs it', async () => {
    const t = build({ verified: legacy });

    const res = await refresh(t);

    expect(t.hashing.comparePassword).toHaveBeenCalledWith('presented', 'bcrypt-of-legacy');
    expect(t.sessionsService.createSession).toHaveBeenCalledTimes(1);
    const { sessionId } = t.sessionsService.createSession.mock.calls[0][0];
    expect('refresh_token' in res && claims(res.refresh_token)).toMatchObject({ sid: sessionId, typ: 'refresh' });
    expect(t.usersService.updateRefreshToken).toHaveBeenCalledWith(USER_ID, null);
    expect(JSON.stringify(t.warn.mock.calls)).toContain('legacy_refresh_used');
  });

  it('a wrong legacy token is refused and nothing is created', async () => {
    const t = build({ verified: legacy });
    t.hashing.comparePassword.mockResolvedValue(false);

    await expect(refresh(t)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
    expect(t.usersService.updateRefreshToken).not.toHaveBeenCalled();
  });

  it('a phone that now belongs to a different user id is refused', async () => {
    const t = build({ verified: legacy });
    t.usersService.findByPhone.mockResolvedValue(user({ id: 999 }));

    await expect(refresh(t)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
  });

  it('a user whose users.refresh_token was already cleared cannot replay a legacy token', async () => {
    const t = build({ verified: legacy });
    t.usersService.findByPhone.mockResolvedValue(user({ refresh_token: null }));

    await expect(refresh(t)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a suspended account is refused on the legacy path too, before any migration', async () => {
    const t = build({ verified: legacy });
    t.usersService.findById.mockResolvedValue(user({ status: AccountStatus.SUSPENDED }));

    await expect(refresh(t)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
  });

  it('after the sunset: 401 TOKEN_FORMAT_RETIRED, without even looking the user up', async () => {
    const t = build({ verified: legacy, sunsetAt: PAST });

    await expect(refresh(t)).rejects.toThrow(TOKEN_FORMAT_RETIRED);
    expect(t.usersService.findById).not.toHaveBeenCalled();
    expect(t.usersService.findByPhone).not.toHaveBeenCalled();
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
  });
});
