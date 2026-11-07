/**
 * ============================================================
 * B5 — account & session endpoints over HTTP
 * ============================================================
 *
 * Real AuthenticationController and SessionsController (with RolesGuard),
 * production ValidationPipe, cookie-parser and the /api/v1 prefix. Services
 * are doubles; the service logic has its own unit and integration tests.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { CanActivate, ExecutionContext, INestApplication, Injectable, ServiceUnavailableException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Request } from 'express';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { SessionsController } from '../src/sessions/sessions.controller';
import { SessionsService } from '../src/sessions/sessions.service';
import { SessionRevocationReason } from '../src/sessions/session.constants';
import { Role } from '../src/common/enums/role.enum';

const SID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const RT = `${b64({})}.${b64({ exp: Math.floor(Date.now() / 1000) + 604800 })}.s`;

/** Stands in for JwtAuthGuard: a Bearer request is user 7 on session SID. */
@Injectable()
class FakeAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();
    if (req.headers.authorization) req.user = { sub: 7, sid: SID, jti: 'jti-a', exp: 1_900_000_000, role: Role.USER };
    return true;
  }
}

describe('B5 — account & session endpoints (e2e)', () => {
  let app: INestApplication;
  let auth: Record<string, jest.Mock>;
  let sessions: Record<string, jest.Mock>;
  const saved = process.env.AUTH_COOKIE_TRANSPORT;

  beforeEach(async () => {
    delete process.env.AUTH_COOKIE_TRANSPORT;
    auth = {
      logoutAll: jest.fn().mockResolvedValue({ message: 'Logged out of all devices', revoked: 3 }),
      changePassword: jest.fn().mockResolvedValue({ message: 'Password changed successfully', access_token: 'a', refresh_token: RT }),
      me: jest.fn().mockResolvedValue({ id: 7, full_name: 'K', phone: '017', email: null, role: Role.USER, status: 'active' }),
      logout: jest.fn(), login: jest.fn(), signup: jest.fn(), refreshTokens: jest.fn(), forgotPassword: jest.fn(), resetPassword: jest.fn(),
      // AUTH-1: the calling session's stored platform (web here)
      sessionPlatform: jest.fn().mockResolvedValue('web'),
    };
    sessions = {
      getActiveSessions: jest.fn().mockResolvedValue([
        { id: SID, device_type: 'web', app_version: null },
        { id: OTHER, device_type: 'web', app_version: null },
      ]),
      revokeOwnSession: jest.fn().mockResolvedValue(true),
      revokeSession: jest.fn().mockResolvedValue(undefined),
      revokeAllUserSessions: jest.fn().mockResolvedValue(1),
      getAllSessionsAdmin: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController, SessionsController],
      providers: [
        { provide: AuthenticationService, useValue: auth },
        { provide: SessionsService, useValue: sessions },
        { provide: APP_GUARD, useClass: FakeAuthGuard },
      ],
    })
      // B6: per-session refresh throttle has its own tests (refresh-session-throttle.guard.spec.ts)
      .overrideGuard(RefreshSessionThrottleGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AccountRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterEach(async () => {
    await app.close();
    if (saved === undefined) delete process.env.AUTH_COOKIE_TRANSPORT; else process.env.AUTH_COOKIE_TRANSPORT = saved;
  });

  const http = () => request(app.getHttpServer());
  const BEARER = { Authorization: 'Bearer a' };
  const setCookies = (res: { headers: Record<string, unknown> }) => (res.headers['set-cookie'] as string[] | undefined) ?? [];

  // ── logout-all ────────────────────────────────────────────────
  describe('POST /auth/logout-all', () => {
    it('200 with the revoked count; passes sub, jti and exp of the caller', async () => {
      const res = await http().post('/api/v1/auth/logout-all').set(BEARER).expect(200);
      expect(res.body).toMatchObject({ message: 'Logged out of all devices', revoked: 3 });
      expect(auth.logoutAll).toHaveBeenCalledWith(7, 'jti-a', 1_900_000_000);
    });

    it('flag ON: clears mm_rt and mm_csrf after success', async () => {
      process.env.AUTH_COOKIE_TRANSPORT = 'true';
      const res = await http().post('/api/v1/auth/logout-all').set(BEARER).expect(200);
      expect(setCookies(res).some((c) => c.startsWith('mm_rt=;') && c.includes('Path=/api/v1/auth'))).toBe(true);
      expect(setCookies(res).some((c) => c.startsWith('mm_csrf=;'))).toBe(true);
    });

    it('a failed revocation is a 503 and clears no cookie', async () => {
      process.env.AUTH_COOKIE_TRANSPORT = 'true';
      auth.logoutAll.mockRejectedValueOnce(new ServiceUnavailableException('Logout could not be completed. Please try again.'));
      const res = await http().post('/api/v1/auth/logout-all').set(BEARER).expect(503);
      expect(setCookies(res)).toEqual([]);
    });
  });

  // ── change-password ───────────────────────────────────────────
  describe('POST /auth/change-password', () => {
    const body = { current_password: 'OldPass1!', new_password: 'NewPass2!' };

    it('200; device info and IP forwarded; new tokens returned', async () => {
      const res = await http().post('/api/v1/auth/change-password').set(BEARER).set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0').send(body).expect(200);
      expect(res.body).toMatchObject({ access_token: 'a', refresh_token: RT });
      const [sub, jti, exp, dto, device] = auth.changePassword.mock.calls[0];
      expect([sub, jti, exp]).toEqual([7, 'jti-a', 1_900_000_000]);
      expect(dto).toEqual(body);
      expect(device).toContain('Chrome');
    });

    it.each([
      [{ new_password: 'NewPass2!' }, 'current_password missing'],
      [{ current_password: 'x', new_password: '12345' }, 'new password too short'],
      // B7b-1 policy: 8–72 bytes, not common.
      [{ current_password: 'x', new_password: 'Abc-123' }, 'new password under 8 characters'],
      [{ current_password: 'x', new_password: 'y'.repeat(73) }, 'new password too long (over 72 bytes)'],
      [{ current_password: 'x', new_password: 'password123' }, 'new password too common'],
      [{ ...{ current_password: 'x', new_password: 'NewPass2!' }, role: 'SUPER_ADMIN' }, 'unknown field'],
    ] as Array<[Record<string, string>, string]>)('400 — %#: %s', async (bad) => {
      await http().post('/api/v1/auth/change-password').set(BEARER).send(bad).expect(400);
      expect(auth.changePassword).not.toHaveBeenCalled();
    });

    it('flag ON: the re-issued session is set as the mm_rt cookie', async () => {
      process.env.AUTH_COOKIE_TRANSPORT = 'true';
      const res = await http().post('/api/v1/auth/change-password').set(BEARER).send(body).expect(200);
      expect(setCookies(res).some((c) => c.startsWith(`mm_rt=${RT};`) && /HttpOnly/i.test(c))).toBe(true);
    });
  });

  // ── me ────────────────────────────────────────────────────────
  it('GET /auth/me → 200 with the identity fields for the caller', async () => {
    const res = await http().get('/api/v1/auth/me').set(BEARER).expect(200);
    expect(res.body).toEqual({ id: 7, full_name: 'K', phone: '017', email: null, role: Role.USER, status: 'active' });
    expect(auth.me).toHaveBeenCalledWith(7);
  });

  // ── sessions ──────────────────────────────────────────────────
  describe('GET /sessions/my', () => {
    it('marks exactly the calling session as current', async () => {
      const res = await http().get('/api/v1/sessions/my').set(BEARER).expect(200);
      const rows = res.body.data as Array<{ id: string; current: boolean; device_type: string }>;
      expect(rows.find((r) => r.id === SID)?.current).toBe(true);
      expect(rows.find((r) => r.id === OTHER)?.current).toBe(false);
      expect(rows[0]).toHaveProperty('device_type', 'web');
    });
  });

  describe('DELETE /sessions/my/:id (07 §3.7 for self-service)', () => {
    it('own live session → 200, revoked with USER_LOGOUT through the ownership-checked path', async () => {
      await http().delete(`/api/v1/sessions/my/${OTHER}`).set(BEARER).expect(200);
      expect(sessions.revokeOwnSession).toHaveBeenCalledWith(7, OTHER, SessionRevocationReason.USER_LOGOUT);
      expect(sessions.revokeSession).not.toHaveBeenCalled();
    });

    it("someone else's / unknown / already revoked → 404 with one generic message", async () => {
      sessions.revokeOwnSession.mockResolvedValue(false);
      const res = await http().delete(`/api/v1/sessions/my/${OTHER}`).set(BEARER).expect(404);
      expect(JSON.stringify(res.body)).toContain('Session not found');
      expect(JSON.stringify(res.body)).not.toContain(OTHER);
    });

    it('a malformed id → 400, never reaches the database', async () => {
      await http().delete('/api/v1/sessions/my/not-a-uuid').set(BEARER).expect(400);
      expect(sessions.revokeOwnSession).not.toHaveBeenCalled();
    });
  });

  describe('admin routes keep their 05 behaviour', () => {
    it('DELETE /sessions/admin/:id still requires SUPER_ADMIN', async () => {
      await http().delete(`/api/v1/sessions/admin/${OTHER}`).set(BEARER).expect(403);
      expect(sessions.revokeSession).not.toHaveBeenCalled();
    });
  });
});
