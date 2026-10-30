/**
 * ============================================================
 * B1 — refresh rotation, unit level
 * ============================================================
 *
 * AuthenticationService with every collaborator doubled. Covers how the
 * service turns a RotationOutcome into a response, that login stores
 * the hash of the very token it returns, and the response shape the web
 * client depends on. The SQL itself — compare-and-set, grace window,
 * family revoke, expiry — is exercised against real PostgreSQL in
 * test/integration/sessions-rotation.int-spec.ts.
 */

// Same stub as test/auth-s1-hardening.e2e-spec.ts: @nestjs/cache-manager
// is ESM-only and arrives transitively through TokenBlacklistService.
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { CallHandler, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import * as bcrypt from 'bcrypt';
import { AuthenticationService } from '../authentication.service';
import { ResponseInterceptor } from '../../common/interceptors/response.interceptor';
import { hashRefreshToken } from '../../sessions/sessions.service';
import { RotationOutcome, SessionDeviceType } from '../../sessions/session.constants';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const USER_ID = 42;
const PHONE = '01700000042';
const SESSION_ID = '7b1c5e2a-0000-4000-8000-000000000001';
const PRESENTED = 'presented-refresh-token';

function makeUser(status = AccountStatus.ACTIVE) {
  return { id: USER_ID, phone: PHONE, role: Role.USER, status, password: 'pw-hash', full_name: 'K', email: null };
}

/** A signed token whose payload can be read back, so tests can see what was embedded. */
const fakeSign = (payload: object, opts: { secret: string }) =>
  Promise.resolve(`${opts.secret}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`);
const payloadOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as Record<string, unknown>;

function build() {
  const usersService = {
    findById: jest.fn().mockResolvedValue(makeUser()),
    findByPhone: jest.fn().mockResolvedValue(makeUser()),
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
    verifyAsync: jest.fn().mockResolvedValue({ sub: USER_ID, phone: PHONE, sid: SESSION_ID }),
  };
  const hashingProvider = {
    hashpassword: jest.fn().mockResolvedValue('bcrypt-of-refresh'),
    comparePassword: jest.fn().mockResolvedValue(true),
  };
  const configService = {
    get: jest.fn((key: string) =>
      ({ JWT_SECRET: 'access-secret', JWT_REFRESH_SECRET: 'refresh-secret' } as Record<string, string>)[key],
    ),
  };

  const service = new AuthenticationService(
    usersService as never,
    hashingProvider as never,
    jwtService as never,
    configService as never,
    { sendWelcomeEmail: jest.fn() } as never,
    { emit: jest.fn() } as never,
    sessionsService as never,
    { blacklistToken: jest.fn() } as never,
    { setOwnPassword: jest.fn() } as never,
  );
  return { service, usersService, sessionsService };
}

describe('AuthenticationService — login opens a session for the token it returns', () => {
  it('stores the hash input of the exact refresh token handed to the client', async () => {
    const { service, sessionsService } = build();

    const res = await service.login({ phone: PHONE, password: 'x' } as never, 'Chrome', '127.0.0.1');

    expect(sessionsService.createSession).toHaveBeenCalledTimes(1);
    const params = sessionsService.createSession.mock.calls[0][0];
    // Before B1 a throwaway token was hashed and a second one returned.
    expect(params.refreshToken).toBe(res.refresh_token);
    expect(params.deviceType).toBe(SessionDeviceType.WEB);
  });

  it('embeds the session id it created as `sid` in both tokens', async () => {
    const { service, sessionsService } = build();

    const res = await service.login({ phone: PHONE, password: 'x' } as never);

    const { sessionId } = sessionsService.createSession.mock.calls[0][0];
    expect(payloadOf(res.refresh_token).sid).toBe(sessionId);
    expect(payloadOf(res.access_token).sid).toBe(sessionId);
  });

  it('mints exactly one token pair per login, not a throwaway pair first', async () => {
    const { service } = build();
    const jwt = (service as unknown as { jwtService: { signAsync: jest.Mock } }).jwtService;

    await service.login({ phone: PHONE, password: 'x' } as never);

    expect(jwt.signAsync).toHaveBeenCalledTimes(2); // one access + one refresh
  });
});

describe('AuthenticationService.refreshTokens — rotation outcomes', () => {
  it('ROTATED: returns the new pair, flagged rotated: true', async () => {
    const { service, sessionsService, usersService } = build();

    const res = await service.refreshTokens({ refresh_token: PRESENTED });

    expect(res).toMatchObject({ rotated: true });
    expect('access_token' in res && res.access_token).toBeTruthy();
    // The token passed to the compare-and-set is the one returned.
    const [sid, presented, issued] = sessionsService.rotateSession.mock.calls[0];
    expect(sid).toBe(SESSION_ID);
    expect(presented).toBe(PRESENTED);
    expect('refresh_token' in res && res.refresh_token).toBe(issued);
    expect(usersService.updateRefreshToken).not.toHaveBeenCalled(); // B2: no longer written
  });

  it('GRACE: issues nothing and tells the caller to keep its tokens', async () => {
    const { service, sessionsService, usersService } = build();
    sessionsService.rotateSession.mockResolvedValue(RotationOutcome.GRACE);

    const res = await service.refreshTokens({ refresh_token: PRESENTED });

    expect(res).toEqual({ message: 'Token already rotated', rotated: false });
    expect(res).not.toHaveProperty('access_token');
    expect(res).not.toHaveProperty('refresh_token');
    expect(usersService.updateRefreshToken).not.toHaveBeenCalled();
  });

  it.each([RotationOutcome.REUSE_DETECTED, RotationOutcome.INVALID])(
    '%s: refuses with 401 and an identical message',
    async (outcome) => {
      const { service, sessionsService, usersService } = build();
      sessionsService.rotateSession.mockResolvedValue(outcome);

      const err = await service.refreshTokens({ refresh_token: PRESENTED }).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(UnauthorizedException);
      // Reuse must not be distinguishable from an ordinary bad token.
      expect((err as UnauthorizedException).message).toBe('Invalid or revoked session');
      expect(usersService.updateRefreshToken).not.toHaveBeenCalled();
    },
  );

  it('does not consult the session at all for a suspended account', async () => {
    const { service, sessionsService, usersService } = build();
    usersService.findById.mockResolvedValue(makeUser(AccountStatus.SUSPENDED));

    await expect(service.refreshTokens({ refresh_token: PRESENTED })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessionsService.rotateSession).not.toHaveBeenCalled();
  });
});

describe('Refresh response shape on the wire (what lib/api/client.ts reads)', () => {
  const ctx = {} as ExecutionContext;
  const wrap = (value: unknown) =>
    lastValueFrom(new ResponseInterceptor().intercept(ctx, { handle: () => of(value) } as CallHandler));

  it('puts the tokens under body.data, not at the top level', async () => {
    const { service } = build();
    const body = (await wrap(await service.refreshTokens({ refresh_token: PRESENTED }))) as unknown as Record<
      string,
      Record<string, unknown> | undefined
    >;

    // The pre-B1 client read body.access_token, which is always undefined.
    expect(body.access_token).toBeUndefined();
    expect(body.data?.access_token).toEqual(expect.any(String));
    expect(body.data?.rotated).toBe(true);
  });

  it('carries rotated: false under body.data for the grace case', async () => {
    const { service, sessionsService } = build();
    sessionsService.rotateSession.mockResolvedValue(RotationOutcome.GRACE);

    const body = (await wrap(await service.refreshTokens({ refresh_token: PRESENTED }))) as unknown as Record<
      string,
      Record<string, unknown> | undefined
    >;

    expect(body.data?.rotated).toBe(false);
    expect(body.data?.access_token).toBeUndefined();
  });
});

describe('hashRefreshToken', () => {
  it('is 64 lowercase hex characters and deterministic', () => {
    const h = hashRefreshToken('abc');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken('abc')).toBe(h);
  });

  it('tells apart two tokens that bcrypt cannot (identical first 72 bytes)', async () => {
    const prefix = 'x'.repeat(72);
    const a = `${prefix}-session-A-token`;
    const b = `${prefix}-session-B-token`;

    // The pre-B1 weakness, demonstrated rather than asserted from memory.
    expect(await bcrypt.compare(b, await bcrypt.hash(a, 4))).toBe(true);
    expect(hashRefreshToken(a)).not.toBe(hashRefreshToken(b));
  });
});
