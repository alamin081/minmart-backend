/**
 * ============================================================
 * S1 — independent auth fixes
 * ============================================================
 *
 * Covers the three changes that need no schema work and therefore
 * ship ahead of B1:
 *
 *   (a) GAP-05 — refresh refuses a non-ACTIVE account and revokes its
 *                sessions                                  (07 §4.1–4.2)
 *   (b) GAP-19 — changing a role revokes every session      (07 §3.6)
 *   (c)          per-route throttling on the credential
 *                endpoints                                 (07 §9, partial)
 *
 * Boots the real controllers with the real global ValidationPipe and,
 * for the throttling block, the real ThrottlerGuard. Repositories and
 * collaborators are doubles; no database and no network.
 *
 * Deliberately NOT covered here, because the behaviour does not exist
 * until a later stage: `revocation_reason` values (B1), per-phone
 * counters and progressive delay (B7), Redis invalidation (B1.6).
 */

/**
 * `@nestjs/cache-manager` v12 ships ESM only, and ts-jest runs this
 * suite as CommonJS. It reaches us transitively through
 * TokenBlacklistService, which the auth service injects. Only the
 * CACHE_MANAGER token is ever read at module-evaluation time, and the
 * blacklist itself is replaced by a double below, so stubbing the
 * module is enough — nothing under test depends on its behaviour.
 */
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { INestApplication, ValidationPipe, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as request from 'supertest';

import { AuthenticationController } from '../src/authentication/authentication.controller';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { AccountRecoveryService } from '../src/authentication/account-recovery.service';
import { HashingProvider } from '../src/authentication/provider/hashing.provider';
import { EmailService } from '../src/email/email.service';
import { SessionsService } from '../src/sessions/sessions.service';
import { TokenBlacklistService } from '../src/sessions/token-blacklist.service';
import { UsersService } from '../src/users/users.service';
import { User } from '../src/users/entities/user.entity';
import { Order } from '../src/orders/entities/order.entity';
import { UserAddressesService } from '../src/user-addresses/user-addresses.service';
import { AuditService } from '../src/audit/audit.service';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { Role } from '../src/common/enums/role.enum';
import { RotationOutcome, SessionRevocationReason } from '../src/sessions/session.constants';

// ─── Fixtures ────────────────────────────────────────────────

const USER_ID = 42;
const PHONE = '01700000042';
const REFRESH_TOKEN = 'a-refresh-token';
const SESSION_ID = '7b1c5e2a-0000-4000-8000-000000000001';

function makeUser(status: AccountStatus, role: Role = Role.USER) {
  return {
    id: USER_ID,
    phone: PHONE,
    full_name: 'Karim Rahman',
    email: 'karim@example.com',
    role,
    status,
    refresh_token: 'legacy-hash',
  };
}

// ═══════════════════════════════════════════════════════════════
// (a) GAP-05 — refresh honours account status
// ═══════════════════════════════════════════════════════════════

describe('POST /auth/refresh — account status (GAP-05)', () => {
  let app: INestApplication;
  let usersService: { findById: jest.Mock; findByPhone: jest.Mock; updateRefreshToken: jest.Mock };
  /** B2: refresh looks the user up by id (and by phone only on the legacy path). */
  const givenUser = (u: ReturnType<typeof makeUser>) => {
    usersService.findById.mockResolvedValue(u);
    usersService.findByPhone.mockResolvedValue(u);
  };
  let sessionsService: {
    validateSession: jest.Mock;
    rotateSession: jest.Mock;
    revokeAllUserSessions: jest.Mock;
  };
  let jwtService: { verifyAsync: jest.Mock; signAsync: jest.Mock };

  beforeEach(async () => {
    usersService = {
      findById: jest.fn(),
      findByPhone: jest.fn(),
      updateRefreshToken: jest.fn().mockResolvedValue(undefined),
    };
    sessionsService = {
      validateSession: jest.fn().mockResolvedValue(true),
      // B1: rotateSession is the single compare-and-set and reports its outcome.
      rotateSession: jest.fn().mockResolvedValue(RotationOutcome.ROTATED),
      revokeAllUserSessions: jest.fn().mockResolvedValue(2),
    };
    jwtService = {
      // The refresh token's own signature is valid; what is under test
      // is what happens after it verifies.
      verifyAsync: jest.fn().mockResolvedValue({ sub: USER_ID, phone: PHONE, sid: SESSION_ID }),
      signAsync: jest.fn().mockResolvedValue('new-token'),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AuthenticationController],
      providers: [
        AuthenticationService,
        { provide: UsersService, useValue: usersService },
        { provide: SessionsService, useValue: sessionsService },
        { provide: JwtService, useValue: jwtService },
        { provide: HashingProvider, useValue: { hashpassword: jest.fn(), comparePassword: jest.fn() } },
        { provide: EmailService, useValue: { sendWelcomeEmail: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: TokenBlacklistService, useValue: { blacklistToken: jest.fn(), isBlacklisted: jest.fn() } },
        { provide: AccountRecoveryService, useValue: { setOwnPassword: jest.fn() } },
        {
          provide: ConfigService,
          // LEGACY_TOKEN_SUNSET_AT unset (B2): legacy tokens still accepted.
          useValue: { get: jest.fn((key: string) => (key === 'JWT_REFRESH_EXPIRY' ? '7d' : key === 'LEGACY_TOKEN_SUNSET_AT' ? undefined : 'secret')) },
        },
      ],
    })
      // B6: per-session refresh throttle has its own tests (refresh-session-throttle.guard.spec.ts)
      .overrideGuard(RefreshSessionThrottleGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AccountRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const refresh = () =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refresh_token: REFRESH_TOKEN });

  it.each([
    ['SUSPENDED', AccountStatus.SUSPENDED],
    ['INACTIVE', AccountStatus.INACTIVE],
  ])('refuses a %s account with 401', async (_label, status) => {
    givenUser(makeUser(status));

    const res = await refresh().expect(401);

    // No new token is minted, by any path.
    expect(jwtService.signAsync).not.toHaveBeenCalled();
    expect(sessionsService.rotateSession).not.toHaveBeenCalled();
    expect(JSON.stringify(res.body)).not.toContain('new-token');
  });

  it.each([
    ['SUSPENDED', AccountStatus.SUSPENDED],
    ['INACTIVE', AccountStatus.INACTIVE],
  ])('revokes every session of a %s account', async (_label, status) => {
    givenUser(makeUser(status));

    await refresh().expect(401);

    expect(sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(
      USER_ID,
      SessionRevocationReason.ACCOUNT_SUSPENDED,
    );
  });

  it('checks status before the session, so a valid session cannot save a suspended account', async () => {
    givenUser(makeUser(AccountStatus.SUSPENDED));

    await refresh().expect(401);

    // The session was never consulted: status is the earlier gate.
    // Since B1 rotateSession is the only call that consults it.
    expect(sessionsService.validateSession).not.toHaveBeenCalled();
    expect(sessionsService.rotateSession).not.toHaveBeenCalled();
  });

  it('refuses a suspended account on the legacy path too (no sid)', async () => {
    jwtService.verifyAsync.mockResolvedValue({ sub: USER_ID, phone: PHONE });
    givenUser(makeUser(AccountStatus.SUSPENDED));

    await refresh().expect(401);

    expect(jwtService.signAsync).not.toHaveBeenCalled();
    expect(sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(
      USER_ID,
      SessionRevocationReason.ACCOUNT_SUSPENDED,
    );
  });

  it('still refuses when the revocation itself fails', async () => {
    givenUser(makeUser(AccountStatus.SUSPENDED));
    sessionsService.revokeAllUserSessions.mockRejectedValue(new Error('db down'));

    // A cleanup failure must not turn the refusal into a 500.
    await refresh().expect(401);
    expect(jwtService.signAsync).not.toHaveBeenCalled();
  });

  it('lets an ACTIVE account refresh as before', async () => {
    givenUser(makeUser(AccountStatus.ACTIVE));

    await refresh().expect(200);

    expect(sessionsService.revokeAllUserSessions).not.toHaveBeenCalled();
    expect(sessionsService.rotateSession).toHaveBeenCalled();
  });

  it('does not disclose the account state in the response body', async () => {
    givenUser(makeUser(AccountStatus.SUSPENDED));

    const res = await refresh().expect(401);
    const body = JSON.stringify(res.body);

    // The phone number and the raw token are the two things that must
    // never be echoed back on an auth failure.
    expect(body).not.toContain(PHONE);
    expect(body).not.toContain(REFRESH_TOKEN);
  });
});

// ═══════════════════════════════════════════════════════════════
// (b) GAP-19 — role change revokes sessions
// ═══════════════════════════════════════════════════════════════

describe('UsersService.updateRole — session revocation (GAP-19)', () => {
  let service: UsersService;
  let userRepo: { findOne: jest.Mock; save: jest.Mock; update: jest.Mock };
  let sessionsService: { revokeAllUserSessions: jest.Mock };

  async function build(currentRole: Role) {
    userRepo = {
      findOne: jest.fn().mockResolvedValue(makeUser(AccountStatus.ACTIVE, currentRole)),
      save: jest.fn((entity) => Promise.resolve(entity)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    sessionsService = { revokeAllUserSessions: jest.fn().mockResolvedValue(3) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Order), useValue: { createQueryBuilder: jest.fn() } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionsService, useValue: sessionsService },
        { provide: UserAddressesService, useValue: { findByUser: jest.fn() } },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  }

  it('revokes every session when the role actually changes', async () => {
    await build(Role.ADMIN);

    await service.updateRole(USER_ID, { role: Role.USER });

    expect(sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(USER_ID, SessionRevocationReason.ROLE_CHANGED);
  });

  it('clears the legacy refresh token as well', async () => {
    await build(Role.ADMIN);

    await service.updateRole(USER_ID, { role: Role.USER });

    // Otherwise the demoted admin refreshes through the legacy path and
    // the revocation achieves nothing.
    expect(userRepo.update).toHaveBeenCalledWith(USER_ID, { refresh_token: null });
  });

  it('revokes on promotion too, not only demotion', async () => {
    await build(Role.USER);

    await service.updateRole(USER_ID, { role: Role.MANAGER });

    expect(sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(USER_ID, SessionRevocationReason.ROLE_CHANGED);
  });

  it('does not sign anyone out when the role is unchanged', async () => {
    await build(Role.MANAGER);

    await service.updateRole(USER_ID, { role: Role.MANAGER });

    expect(sessionsService.revokeAllUserSessions).not.toHaveBeenCalled();
    expect(userRepo.update).not.toHaveBeenCalled();
  });

  it('still refuses to touch a SUPER_ADMIN, and revokes nothing', async () => {
    await build(Role.SUPER_ADMIN);

    await expect(service.updateRole(USER_ID, { role: Role.USER })).rejects.toThrow();
    expect(sessionsService.revokeAllUserSessions).not.toHaveBeenCalled();
  });

  it('persists the new role', async () => {
    await build(Role.ADMIN);

    const saved = await service.updateRole(USER_ID, { role: Role.MANAGER });

    expect(saved.role).toBe(Role.MANAGER);
  });
});

// ═══════════════════════════════════════════════════════════════
// (c) Per-route throttling
// ═══════════════════════════════════════════════════════════════

describe('credential endpoints are rate limited', () => {
  let app: INestApplication;
  let authService: Record<string, jest.Mock>;

  // AUTH-2 raised the per-IP defaults (CGNAT, config/rate-limits.ts) and
  // made them env-configurable. These tests prove the per-route override
  // mechanism, so they pin the pre-AUTH-2 values through those env keys.
  // The AUTH-2 defaults are tested in auth2-ip-and-limits.e2e-spec.ts.
  const PINNED = { RATE_LOGIN_IP_LIMIT: '10', RATE_RESET_IP_LIMIT: '5', RATE_SIGNUP_IP_LIMIT: '5', RATE_REFRESH_IP_LIMIT: '30' };
  beforeAll(() => Object.assign(process.env, PINNED));
  afterAll(() => {
    for (const key of Object.keys(PINNED)) delete process.env[key];
  });

  beforeEach(async () => {
    authService = {
      signup: jest.fn().mockResolvedValue({ message: 'ok' }),
      login: jest.fn().mockRejectedValue(new UnauthorizedException('Invalid credentials')),
      refreshTokens: jest.fn().mockResolvedValue({ message: 'ok' }),
      logout: jest.fn().mockResolvedValue({ message: 'ok' }),
      forgotPassword: jest.fn().mockResolvedValue({ message: 'ok' }),
      resetPassword: jest.fn().mockResolvedValue({ message: 'ok' }),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        // The production global limit, so the test proves the per-route
        // override is doing the work rather than the default.
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
      ],
      controllers: [AuthenticationController],
      providers: [
        { provide: AuthenticationService, useValue: authService },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    })
      // B6: per-session refresh throttle has its own tests (refresh-session-throttle.guard.spec.ts)
      .overrideGuard(RefreshSessionThrottleGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AccountRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  /** Fire n requests in sequence and return the status codes. */
  async function hammer(
    path: string,
    body: Record<string, unknown>,
    n: number,
  ): Promise<number[]> {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) {
      const res = await request(app.getHttpServer()).post(path).send(body);
      codes.push(res.status);
    }
    return codes;
  }

  it('login: the 11th attempt in a minute is 429', async () => {
    const codes = await hammer('/auth/login', { phone: PHONE, password: 'wrong-password' }, 12);

    // The first ten are let through to the service (and fail 401 there).
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    expect(codes[11]).toBe(429);
    // The service is never reached once the limit trips.
    expect(authService.login).toHaveBeenCalledTimes(10);
  });

  it('login is far tighter than the global 100/min default', async () => {
    const codes = await hammer('/auth/login', { phone: PHONE, password: 'wrong-password' }, 11);
    expect(codes).toContain(429);
  });

  it('forgot-password: the 6th request is 429', async () => {
    const codes = await hammer('/auth/forgot-password', { email: 'karim@example.com' }, 7);

    expect(codes[4]).toBe(200);
    expect(codes[5]).toBe(429);
    expect(authService.forgotPassword).toHaveBeenCalledTimes(5);
  });

  it('reset-password: the 6th request is 429', async () => {
    const codes = await hammer(
      '/auth/reset-password',
      { email: 'karim@example.com', token: 'tok', new_password: 'Str0ng!Passw0rd' },
      7,
    );

    expect(codes[5]).toBe(429);
    expect(authService.resetPassword).toHaveBeenCalledTimes(5);
  });

  it('signup: the 6th request is 429', async () => {
    const codes = await hammer(
      '/auth/signup',
      { full_name: 'A B', phone: PHONE, password: 'Str0ng!Passw0rd' },
      7,
    );

    expect(codes[5]).toBe(429);
  });

  it('refresh is limited, but loosely enough for many tabs', async () => {
    const codes = await hammer('/auth/refresh', { refresh_token: REFRESH_TOKEN }, 31);

    // 30 succeed — a browser with several tabs refreshing at once must
    // not lock the user out of their own account.
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
    expect(codes[30]).toBe(429);
  });

  it('a throttled response discloses nothing about the account', async () => {
    const codes = await hammer('/auth/login', { phone: PHONE, password: 'wrong-password' }, 11);
    expect(codes[10]).toBe(429);

    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: PHONE, password: 'wrong-password' })
      .expect(429);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(PHONE);
    expect(body).not.toContain('wrong-password');
  });
});
