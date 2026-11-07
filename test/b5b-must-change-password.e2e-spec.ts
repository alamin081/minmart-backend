/**
 * ============================================================
 * B5b — must_change_password over HTTP
 * ============================================================
 *
 * Real AuthenticationController, SessionsController and
 * AdminPasswordResetController, the real MustChangePasswordGuard
 * (global, after a stand-in for JwtAuthGuard), RolesGuard, ValidationPipe
 * and /api/v1 prefix. Services are doubles; `flagged` is the user's
 * must_change_password column.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { CanActivate, Controller, ExecutionContext, Get, INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Request } from 'express';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { AccountRecoveryService } from '../src/authentication/account-recovery.service';
import { AdminPasswordResetController } from '../src/authentication/admin-password-reset.controller';
import { SessionsController } from '../src/sessions/sessions.controller';
import { SessionsService } from '../src/sessions/sessions.service';
import { MustChangePasswordGuard } from '../src/common/guards/must-change-password.guard';
import { Role } from '../src/common/enums/role.enum';

const SID = '11111111-1111-4111-8111-111111111111';
let role: Role = Role.USER;

@Injectable()
class FakeAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();
    if (req.headers.authorization) req.user = { sub: 7, sid: SID, jti: 'j', exp: 1_900_000_000, role };
    return true;
  }
}

/** An ordinary authenticated route standing in for "everything else". */
@Controller('orders')
class OrdersProbeController {
  @Get('mine')
  mine() {
    return { orders: [] };
  }
}

describe('B5b — must_change_password (e2e)', () => {
  let app: INestApplication;
  let flagged: boolean;
  let auth: Record<string, jest.Mock>;
  let recovery: Record<string, jest.Mock>;

  beforeEach(async () => {
    flagged = true;
    role = Role.USER;
    auth = {
      refreshTokens: jest.fn().mockResolvedValue({ message: 'ok', rotated: true, access_token: 'a2', refresh_token: 'r2' }),
      changePassword: jest.fn(async () => {
        flagged = false; // what setOwnPassword does in the real service
        return { message: 'Password changed successfully', access_token: 'a3', refresh_token: 'r3' };
      }),
      logout: jest.fn().mockResolvedValue({ message: 'Logged out successfully' }),
      // AUTH-1: the calling session's stored platform (web here)
      sessionPlatform: jest.fn().mockResolvedValue('web'),
      logoutAll: jest.fn().mockResolvedValue({ message: 'Logged out of all devices', revoked: 2 }),
      me: jest.fn().mockResolvedValue({ id: 7, full_name: 'K', phone: '017', email: null, role: Role.USER, status: 'active' }),
      login: jest.fn().mockResolvedValue({ access_token: 'a', refresh_token: 'r' }),
      signup: jest.fn(), forgotPassword: jest.fn(), resetPassword: jest.fn(),
    };
    recovery = {
      mustChangePassword: jest.fn(async () => flagged),
      adminResetPassword: jest.fn().mockResolvedValue({ message: 'm', user_id: 2, temporary_password: 'Tmp_0123456789ab', must_change_password: true }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthenticationController, SessionsController, AdminPasswordResetController, OrdersProbeController],
      providers: [
        { provide: AuthenticationService, useValue: auth },
        { provide: AccountRecoveryService, useValue: recovery },
        { provide: SessionsService, useValue: { getActiveSessions: jest.fn().mockResolvedValue([]), revokeOwnSession: jest.fn().mockResolvedValue(true) } },
        { provide: APP_GUARD, useClass: FakeAuthGuard },
        { provide: APP_GUARD, useClass: MustChangePasswordGuard },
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
  });

  const http = () => request(app.getHttpServer());
  const B = { Authorization: 'Bearer a' };

  describe('a user with must_change_password = true', () => {
    it('(গ) gets 403 PASSWORD_CHANGE_REQUIRED on an ordinary route', async () => {
      const res = await http().get('/api/v1/orders/mine').set(B).expect(403);
      expect(JSON.stringify(res.body)).toContain('PASSWORD_CHANGE_REQUIRED');
    });

    it('(ক) can still refresh — the access token must not strand them', async () => {
      await http().post('/api/v1/auth/refresh').send({ refresh_token: 'r1' }).expect(200);
      expect(auth.refreshTokens).toHaveBeenCalled();
    });

    it('can still log in (login is @Public)', async () => {
      await http().post('/api/v1/auth/login').send({ phone: '01700000007', password: 'Tmp_0123456789ab' }).expect(200);
    });

    it('(খ) can change the password — and afterwards ordinary routes work again', async () => {
      await http().post('/api/v1/auth/change-password').set(B).send({ current_password: 'Tmp_0123456789ab', new_password: 'MyOwnPass1' }).expect(200);
      await http().get('/api/v1/orders/mine').set(B).expect(200);
    });

    it.each([
      ['post', '/api/v1/auth/logout'],
      ['post', '/api/v1/auth/logout-all'],
      ['get', '/api/v1/auth/me'],
      ['get', '/api/v1/sessions/my'],
    ])('can use the allow-listed %s %s', async (method, path) => {
      const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[method](path).set(B);
      expect(res.status).toBe(200);
    });

    it('cannot revoke individual sessions (not on the allow-list) → 403', async () => {
      await http().delete(`/api/v1/sessions/my/${SID}`).set(B).expect(403);
    });
  });

  it('a user with must_change_password = false is unaffected everywhere', async () => {
    flagged = false;
    await http().get('/api/v1/orders/mine').set(B).expect(200);
    await http().delete(`/api/v1/sessions/my/${SID}`).set(B).expect(200);
  });

  describe('POST /admin/users/:id/reset-password', () => {
    it('SUPER_ADMIN → 200, the one-time password in the body, Cache-Control: no-store', async () => {
      role = Role.SUPER_ADMIN;
      flagged = false;
      const res = await http().post('/api/v1/admin/users/2/reset-password').set(B).expect(200);
      expect(res.body).toMatchObject({ temporary_password: 'Tmp_0123456789ab', must_change_password: true });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['pragma']).toBe('no-cache');
      expect(recovery.adminResetPassword).toHaveBeenCalledWith(7, 2, expect.any(String));
    });

    it.each([Role.ADMIN, Role.MANAGER, Role.USER])('%s → 403', async (r) => {
      role = r;
      flagged = false;
      await http().post('/api/v1/admin/users/2/reset-password').set(B).expect(403);
      expect(recovery.adminResetPassword).not.toHaveBeenCalled();
    });

    it('a non-numeric id → 400', async () => {
      role = Role.SUPER_ADMIN;
      flagged = false;
      await http().post('/api/v1/admin/users/abc/reset-password').set(B).expect(400);
    });

    it('a SUPER_ADMIN who is themselves flagged must change their password first → 403', async () => {
      role = Role.SUPER_ADMIN;
      flagged = true;
      await http().post('/api/v1/admin/users/2/reset-password').set(B).expect(403);
    });
  });
});
