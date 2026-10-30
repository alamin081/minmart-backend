/**
 * Configuration hardening
 *   A. access tokens live 10 minutes unless JWT_ACCESS_EXPIRY says otherwise
 *   B. DB_PORT is mandatory — no silent 5432 in the app or the migration CLI
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { JwtService } from '@nestjs/jwt';
import { parseDbPort, validateEnvironment } from '../env.validation';
import { getDatabaseConfig } from '../database.config';
import { AuthenticationService } from '../../authentication/authentication.service';
import { DEFAULT_ACCESS_EXPIRY } from '../../authentication/token-policy';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const SRC = resolve(__dirname, '../..');
const DB = { DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd' };

// ═══════════════════════════════════════════════════════════════
// B. DB_PORT
// ═══════════════════════════════════════════════════════════════

describe('parseDbPort', () => {
  it.each([['5433', 5433], [' 5433 ', 5433], ['1', 1], ['65535', 65535], [5432, 5432]])('accepts %p', (raw, port) => {
    expect(parseDbPort(raw)).toBe(port);
  });

  it.each([[undefined], [null], [''], ['   ']])('missing (%p) → "Missing required environment variable: DB_PORT"', (raw) => {
    expect(() => parseDbPort(raw)).toThrow('Missing required environment variable: DB_PORT');
  });

  it.each([['abc'], ['0'], ['65536'], ['70000'], ['54.3'], ['-1'], ['5433abc'], ['0x1539'], ['1e3']])('invalid (%p) → refused', (raw) => {
    expect(() => parseDbPort(raw)).toThrow('Invalid DB_PORT');
  });

  it('the error never echoes the value it was given', () => {
    expect(() => parseDbPort('secret-looking-value')).toThrow(expect.objectContaining({ message: expect.not.stringContaining('secret-looking-value') }));
  });
});

describe('validateEnvironment — DB_PORT', () => {
  it('startup fails when DB_PORT is missing', () => {
    expect(() => validateEnvironment({ ...DB })).toThrow('DB_PORT');
  });

  it('startup fails when DB_PORT is invalid', () => {
    expect(() => validateEnvironment({ ...DB, DB_PORT: 'abc' })).toThrow('Invalid DB_PORT');
  });

  it('startup succeeds with a valid DB_PORT', () => {
    expect(() => validateEnvironment({ ...DB, DB_PORT: '5433' })).not.toThrow();
  });
});

describe('getDatabaseConfig — DB_PORT', () => {
  const cfg = (env: Record<string, string | undefined>) => ({ get: (k: string) => env[k] }) as never;

  it('uses DB_PORT as a number', () => {
    expect(getDatabaseConfig(cfg({ ...DB, DB_PORT: '5433' }))).toMatchObject({ port: 5433 });
  });

  it('has no 5432 fallback: missing DB_PORT throws', () => {
    expect(() => getDatabaseConfig(cfg({ ...DB }))).toThrow('DB_PORT');
  });
});

describe('data-source.ts (migration CLI) — DB_PORT', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    jest.resetModules();
  });

  /** Load data-source.ts with exactly `env`, without reading any .env file. */
  function load(env: Record<string, string>) {
    process.env = { ...env };
    let ds: { options: { port?: number } } | undefined;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: jest.fn() }));
      ds = require('../../data-source').default;
    });
    return ds!;
  }

  it('refuses to load without DB_PORT', () => {
    expect(() => load({ ...DB })).toThrow('DB_PORT');
  });

  it('refuses an invalid DB_PORT', () => {
    expect(() => load({ ...DB, DB_PORT: 'abc' })).toThrow('Invalid DB_PORT');
  });

  it('uses the explicit DB_PORT', () => {
    expect(load({ ...DB, DB_PORT: '5433' }).options.port).toBe(5433);
  });

  it('no silent 5432 fallback remains in the source', () => {
    for (const f of ['data-source.ts', 'config/database.config.ts']) {
      expect(readFileSync(resolve(SRC, f), 'utf8')).not.toMatch(/5432['"]?\s*\)?[,;]?\s*$|\|\|\s*['"]?5432/m);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// A. Access-token lifetime
// ═══════════════════════════════════════════════════════════════

describe('access-token lifetime', () => {
  it('the default is 10 minutes', () => {
    expect(DEFAULT_ACCESS_EXPIRY).toBe('10m');
  });

  it("no `|| '15m'` signing fallback is left in the JWT setup", () => {
    for (const f of ['app.module.ts', 'authentication/authentication.module.ts', 'authentication/authentication.service.ts']) {
      expect(readFileSync(resolve(SRC, f), 'utf8')).not.toMatch(/\|\|\s*'15m'/);
    }
  });

  function build(env: Record<string, string | undefined>) {
    const config = { get: (k: string) => ({ JWT_SECRET: 'a', JWT_REFRESH_SECRET: 'r', ...env })[k] };
    const user = { id: 7, phone: '01700000007', full_name: 'K', email: null, password: 'h', role: Role.USER, status: AccountStatus.ACTIVE };
    const service = new AuthenticationService(
      { findByPhone: jest.fn().mockResolvedValue(user), updateRefreshToken: jest.fn() } as never,
      { comparePassword: jest.fn().mockResolvedValue(true) } as never,
      new JwtService(),
      config as never,
      { sendWelcomeEmail: jest.fn() } as never,
      { emit: jest.fn() } as never,
      { createSession: jest.fn().mockResolvedValue(undefined) } as never,
      { blacklistToken: jest.fn() } as never,
      { setOwnPassword: jest.fn() } as never,
    );
    return service;
  }
  const lifetime = (t: string) => {
    const p = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
    return p.exp - p.iat;
  };

  it('JWT_ACCESS_EXPIRY unset → access token lives 600 s; refresh lifetime unchanged (7d)', async () => {
    const res = await build({}).login({ phone: '01700000007', password: 'x' } as never);
    expect(lifetime(res.access_token)).toBe(600);
    expect(lifetime(res.refresh_token)).toBe(7 * 24 * 3600);
  });

  it('JWT_ACCESS_EXPIRY=10m → 600 s; the env value is still honoured when set', async () => {
    expect(lifetime((await build({ JWT_ACCESS_EXPIRY: '10m' }).login({ phone: '01700000007', password: 'x' } as never)).access_token)).toBe(600);
    expect(lifetime((await build({ JWT_ACCESS_EXPIRY: '5m' }).login({ phone: '01700000007', password: 'x' } as never)).access_token)).toBe(300);
  });
});
