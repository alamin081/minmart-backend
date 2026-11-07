/**
 * ============================================================
 * B6 — trusted client IP (TRUSTED_PROXIES → trust proxy → req.ip)
 * ============================================================
 *
 * Real Express `trust proxy` evaluation over real HTTP (supertest connects
 * from 127.0.0.1). Two angles:
 *  - the helper itself, under trusted and untrusted sockets;
 *  - the real AuthenticationController handing the IP to the service for
 *    sessions/audit — it used to take the LEFT-most X-Forwarded-For entry.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { Controller, Get, INestApplication, Req, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Request } from 'express';
import * as request from 'supertest';
import { parseTrustedProxies, resolveClientIp, DEFAULT_TRUSTED_PROXIES } from '../src/common/http/client-ip';
import { AuthenticationController } from '../src/authentication/authentication.controller';
import { AuthenticationService } from '../src/authentication/authentication.service';
import { RefreshSessionThrottleGuard } from '../src/authentication/refresh-session-throttle.guard';
import { AccountRateLimitGuard } from '../src/authentication/account-rate-limit.guard';
import { validateEnvironment } from '../src/config/env.validation';

@Controller()
class IpProbeController {
  @Get('ip')
  ip(@Req() req: Request) {
    return { ip: resolveClientIp(req) };
  }
}

async function appWith(trusted: string, extra: { controllers?: unknown[]; providers?: unknown[] } = {}) {
  const moduleRef = await Test.createTestingModule({
    controllers: [IpProbeController, ...((extra.controllers as never[]) ?? [])],
    providers: (extra.providers as never[]) ?? [],
  })
    .overrideGuard(RefreshSessionThrottleGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AccountRateLimitGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', parseTrustedProxies(trusted));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
  return app;
}
const ipOf = async (app: INestApplication, xff?: string) => {
  const r = request(app.getHttpServer()).get('/ip');
  return (await (xff ? r.set('X-Forwarded-For', xff) : r)).body.ip as string;
};
const SOCKET = /^(::ffff:)?127\.0\.0\.1$|^::1$/;

// ═══════════════════════════════════════════════════════════════
describe('parseTrustedProxies / TRUSTED_PROXIES validation', () => {
  it('default is loopback,uniquelocal', () => {
    expect(DEFAULT_TRUSTED_PROXIES).toBe('loopback,uniquelocal');
    expect(parseTrustedProxies(undefined)).toEqual(['loopback', 'uniquelocal']);
    expect(parseTrustedProxies('')).toEqual(['loopback', 'uniquelocal']);
  });

  it.each([['loopback'], ['10.0.0.0/8'], ['172.18.0.3'], ['loopback, 172.18.0.0/16'], ['::1'], ['fd00::/8'], ['linklocal']])('accepts %p', (v) => {
    expect(() => parseTrustedProxies(v)).not.toThrow();
  });

  it.each([['*'], ['true'], ['1'], ['all'], ['loopback,'], ['10.0.0.0/33'], ['::/129'], ['example.com'], ['256.1.1.1']])('refuses %p (startup fails)', (v) => {
    expect(() => parseTrustedProxies(v)).toThrow('Invalid TRUSTED_PROXIES');
    expect(() =>
      validateEnvironment({ DB_HOST: 'h', DB_PORT: '5433', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', TRUSTED_PROXIES: v }),
    ).toThrow('Invalid TRUSTED_PROXIES');
  });

  it.each([['REFRESH_SESSION_LIMIT'], ['REFRESH_SESSION_TTL_SECONDS']])('%s must be a positive integer when set', (key) => {
    const base = { DB_HOST: 'h', DB_PORT: '5433', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd' };
    expect(() => validateEnvironment({ ...base, [key]: '10' })).not.toThrow();
    for (const bad of ['0', '-1', 'x', '1.5']) expect(() => validateEnvironment({ ...base, [key]: bad })).toThrow(key);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('resolveClientIp over real HTTP', () => {
  describe('caller is NOT a trusted proxy (TRUSTED_PROXIES=10.0.0.0/8, socket is 127.0.0.1)', () => {
    let app: INestApplication;
    beforeAll(async () => (app = await appWith('10.0.0.0/8')));
    afterAll(() => app.close());

    it('a spoofed X-Forwarded-For is ignored: the socket address is the client', async () => {
      expect(await ipOf(app, '203.0.113.77')).toMatch(SOCKET);
      expect(await ipOf(app, '198.51.100.1, 203.0.113.88')).toMatch(SOCKET);
    });
  });

  describe('caller IS the trusted proxy (loopback)', () => {
    let app: INestApplication;
    beforeAll(async () => (app = await appWith('loopback')));
    afterAll(() => app.close());

    it('Cloudflare-style chain "client-typed, real": the RIGHT-most untrusted entry wins', async () => {
      expect(await ipOf(app, '203.0.113.55, 119.15.154.137')).toBe('119.15.154.137');
    });

    it('a private address typed by the client cannot hide behind uniquelocal when only loopback is trusted', async () => {
      expect(await ipOf(app, '10.9.9.9, 119.15.154.137')).toBe('119.15.154.137');
    });

    it('no X-Forwarded-For: the proxy itself (what the frontend middleware produces for non-Cloudflare traffic)', async () => {
      expect(await ipOf(app)).toMatch(SOCKET);
    });
  });
});

// ═══════════════════════════════════════════════════════════════
describe('AuthenticationController passes the trusted IP, not the left-most header entry', () => {
  let app: INestApplication;
  const auth = {
    login: jest.fn().mockResolvedValue({ user: { id: 1 }, access_token: 'a', refresh_token: 'r' }),
    signup: jest.fn().mockResolvedValue({ user: { id: 1 }, access_token: 'a', refresh_token: 'r' }),
    changePassword: jest.fn(),
    refreshTokens: jest.fn(), logout: jest.fn(), logoutAll: jest.fn(), me: jest.fn(), forgotPassword: jest.fn(), resetPassword: jest.fn(),
  };
  beforeAll(async () => {
    app = await appWith('loopback', { controllers: [AuthenticationController], providers: [{ provide: AuthenticationService, useValue: auth }] });
  });
  afterAll(() => app.close());

  it('login: session IP is the real client (right-most), never the spoofed left-most value', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', '203.0.113.99, 119.15.154.137')
      .send({ phone: '01700000001', password: 'Password1!' })
      .expect(200);
    const ip = auth.login.mock.calls[0][2];
    expect(ip).toBe('119.15.154.137');
    expect(ip).not.toBe('203.0.113.99');
  });

  it('signup: same rule', async () => {
    await request(app.getHttpServer())
      .post('/auth/signup')
      .set('X-Forwarded-For', '203.0.113.99, 119.15.154.140')
      .send({ phone: '01700000002', password: 'Password1!', full_name: 'K' })
      .expect(201);
    expect(auth.signup.mock.calls[0][2]).toBe('119.15.154.140');
  });
});
