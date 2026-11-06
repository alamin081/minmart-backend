/**
 * Shared harness for the T0 e2e specs.
 *
 * Unlike the older specs, which stand in for authentication with a
 * middleware, these boot the REAL JwtAuthGuard as the global APP_GUARD and
 * send real signed access tokens, so 401 on protected routes and the
 * optional caller on @Public() routes are the production behaviour. Only
 * the blacklist and the session store are doubles. The pipes and
 * interceptors are the ones main.ts installs. No database is touched.
 */

// The blacklist and session store are doubles; their modules import
// ESM-only builds that the e2e Jest config does not transform.
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { INestApplication, Provider, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';

import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { TokenBlacklistService } from '../src/sessions/token-blacklist.service';
import { SessionsService } from '../src/sessions/sessions.service';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { CustomerViewInterceptor } from '../src/common/interceptors/customer-view.interceptor';
import { Role } from '../src/common/enums/role.enum';

const JWT_SECRET = 't0-e2e-access-secret';
const jwt = new JwtService({ secret: JWT_SECRET });

/** Providers that make the real JwtAuthGuard the global guard. */
export function authProviders(): Provider[] {
  return [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: JwtService, useValue: jwt },
    {
      provide: ConfigService,
      useValue: { get: (k: string) => (k === 'JWT_SECRET' ? JWT_SECRET : undefined) },
    },
    { provide: TokenBlacklistService, useValue: { isBlacklisted: async () => false } },
    { provide: SessionsService, useValue: { isSessionActive: async () => true } },
  ];
}

/** A modern (B2) access token for a user with the given role. */
export function bearer(role: Role, sub = 1): string {
  const token = jwt.sign(
    { sub, phone: `0170000${String(sub).padStart(4, '0')}`, role, sid: randomUUID(), jti: randomUUID(), typ: 'access', ver: 1 },
    { secret: JWT_SECRET, expiresIn: '5m' },
  );
  return `Bearer ${token}`;
}

/** An expired token with a valid signature. */
export function expiredBearer(role: Role): string {
  const token = jwt.sign(
    { sub: 1, phone: '01700000001', role, sid: randomUUID(), jti: randomUUID(), typ: 'access', ver: 1, exp: Math.floor(Date.now() / 1000) - 60 },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

/** Same global pipe and interceptors as main.ts. */
export function applyMainPipeline(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor(), new CustomerViewInterceptor());
}

/** Every key name in a payload, at any depth. */
export function collectKeys(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((v) => collectKeys(v, found));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      found.add(key);
      collectKeys(child, found);
    }
  }
  return found;
}
