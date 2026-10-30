/**
 * B3 — cookie settings, transport resolution and startup validation.
 */

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import {
  AMBIGUOUS_TOKEN_TRANSPORT,
  BODY_TRANSPORT_RETIRED,
  NO_REFRESH_TOKEN,
  cookieSettings,
  resolveRefreshTransport,
  safeEqual,
} from '../auth-cookies';
import { validateEnvironment } from '../../config/env.validation';
import { parseFrontendOrigin } from '../../config/cors.config';

const DB = { DB_HOST: 'h', DB_PORT: '5433', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd' };
const DAY = 86_400_000;

describe('cookieSettings', () => {
  it('flag defaults to OFF; only the exact string "true" turns it on', () => {
    expect(cookieSettings({}).enabled).toBe(false);
    for (const v of ['false', 'TRUE', '1', 'yes', '']) expect(cookieSettings({ AUTH_COOKIE_TRANSPORT: v }).enabled).toBe(false);
    expect(cookieSettings({ AUTH_COOKIE_TRANSPORT: 'true' }).enabled).toBe(true);
  });

  it('Secure defaults to ON in every environment', () => {
    for (const NODE_ENV of [undefined, 'development', 'test', 'staging', 'production']) {
      expect(cookieSettings({ NODE_ENV }).secure).toBe(true);
    }
  });

  it('COOKIE_SECURE=false turns Secure off outside production only', () => {
    expect(cookieSettings({ NODE_ENV: 'development', COOKIE_SECURE: 'false' }).secure).toBe(false);
    expect(cookieSettings({ NODE_ENV: 'staging', COOKIE_SECURE: 'false' }).secure).toBe(false);
  });

  it('production: Secure is always true — no env value can change it', () => {
    for (const COOKIE_SECURE of [undefined, '', 'false', 'FALSE', '0', 'no', 'true']) {
      expect(cookieSettings({ NODE_ENV: 'production', COOKIE_SECURE }).secure).toBe(true);
    }
  });

  it('cutover: unset → open; future → open; past or now → closed', () => {
    const now = Date.parse('2026-11-01T00:00:00Z');
    expect(cookieSettings({}, now).cutoverPassed).toBe(false);
    expect(cookieSettings({ LEGACY_COOKIE_CUTOVER_AT: '2026-11-02T00:00:00Z' }, now).cutoverPassed).toBe(false);
    expect(cookieSettings({ LEGACY_COOKIE_CUTOVER_AT: '2026-11-01T00:00:00Z' }, now).cutoverPassed).toBe(true);
    expect(cookieSettings({ LEGACY_COOKIE_CUTOVER_AT: '2026-10-01T00:00:00+06:00' }, now).cutoverPassed).toBe(true);
  });
});

describe('resolveRefreshTransport', () => {
  const req = (cookies: Record<string, string> = {}) => ({ cookies }) as unknown as Request;
  const open = { enabled: true, secure: true, cutoverPassed: false };
  const closed = { ...open, cutoverPassed: true };

  it('cookie only → cookie', () => {
    expect(resolveRefreshTransport(req({ mm_rt: 'A' }), undefined, open)).toEqual({ kind: 'cookie', token: 'A' });
  });
  it('body only → body (window open)', () => {
    expect(resolveRefreshTransport(req(), 'A', open)).toEqual({ kind: 'body', token: 'A' });
  });
  it('cookie and the same body token → body', () => {
    expect(resolveRefreshTransport(req({ mm_rt: 'A' }), 'A', open)).toEqual({ kind: 'body', token: 'A' });
  });
  it('cookie and a different body token → 400 AMBIGUOUS_TOKEN_TRANSPORT', () => {
    expect(() => resolveRefreshTransport(req({ mm_rt: 'B' }), 'A', open)).toThrow(new BadRequestException(AMBIGUOUS_TOKEN_TRANSPORT));
  });
  it('different tokens are 400 even after the cutover (ambiguity is checked first)', () => {
    expect(() => resolveRefreshTransport(req({ mm_rt: 'B' }), 'A', closed)).toThrow(BadRequestException);
  });
  it('neither → 401 NO_REFRESH_TOKEN; empty values count as absent', () => {
    expect(() => resolveRefreshTransport(req(), undefined, open)).toThrow(new UnauthorizedException(NO_REFRESH_TOKEN));
    expect(() => resolveRefreshTransport(req({ mm_rt: '' }), '', open)).toThrow(UnauthorizedException);
  });
  it('after the cutover any body token → 401 BODY_TRANSPORT_RETIRED, with or without the cookie', () => {
    expect(() => resolveRefreshTransport(req(), 'A', closed)).toThrow(new UnauthorizedException(BODY_TRANSPORT_RETIRED));
    expect(() => resolveRefreshTransport(req({ mm_rt: 'A' }), 'A', closed)).toThrow(BODY_TRANSPORT_RETIRED);
    expect(resolveRefreshTransport(req({ mm_rt: 'A' }), undefined, closed)).toEqual({ kind: 'cookie', token: 'A' });
  });
  it('a non-string cookie value is ignored', () => {
    expect(() => resolveRefreshTransport({ cookies: { mm_rt: { x: 1 } } } as unknown as Request, undefined, open)).toThrow(NO_REFRESH_TOKEN);
  });
});

describe('safeEqual', () => {
  it('equal non-empty strings only', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
    expect(safeEqual(undefined, undefined)).toBe(false);
    expect(safeEqual(['abc'], 'abc')).toBe(false);
  });
});

describe('validateEnvironment — B3', () => {
  it('flag / COOKIE_SECURE accept only "true", "false" or unset', () => {
    expect(() => validateEnvironment({ ...DB, AUTH_COOKIE_TRANSPORT: 'true', COOKIE_SECURE: 'false' })).not.toThrow();
    expect(() => validateEnvironment({ ...DB, AUTH_COOKIE_TRANSPORT: 'yes' })).toThrow('Invalid AUTH_COOKIE_TRANSPORT');
    expect(() => validateEnvironment({ ...DB, COOKIE_SECURE: '0' })).toThrow('Invalid COOKIE_SECURE');
  });

  it('production refuses COOKIE_SECURE=false at startup', () => {
    expect(() => validateEnvironment({ ...DB, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(/not allowed in production/);
    expect(() => validateEnvironment({ ...DB, NODE_ENV: 'production', COOKIE_SECURE: 'true' })).not.toThrow();
    expect(() => validateEnvironment({ ...DB, NODE_ENV: 'development', COOKIE_SECURE: 'false' })).not.toThrow();
  });

  it('LEGACY_COOKIE_CUTOVER_AT: at most 7 days away; past dates allowed; bad format refused', () => {
    const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: iso(6 * DAY) })).not.toThrow();
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: iso(7 * DAY - 60_000) })).not.toThrow();
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: iso(8 * DAY) })).toThrow(/more than 7 days/);
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: '2020-01-01T00:00:00Z' })).not.toThrow();
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: 'next week' })).toThrow('Invalid LEGACY_COOKIE_CUTOVER_AT');
    expect(() => validateEnvironment({ ...DB, LEGACY_COOKIE_CUTOVER_AT: '' })).not.toThrow();
  });

  it('FRONTEND_URL must be a bare http(s) origin', () => {
    for (const ok of ['http://localhost:4000', 'https://demo.mimmart.app']) {
      expect(() => validateEnvironment({ ...DB, FRONTEND_URL: ok })).not.toThrow();
    }
    for (const bad of ['*', 'https://demo.mimmart.app/', 'https://demo.mimmart.app/app', 'ftp://x.example', 'demo.mimmart.app']) {
      expect(() => validateEnvironment({ ...DB, FRONTEND_URL: bad })).toThrow('Invalid FRONTEND_URL');
    }
  });

  it('parseFrontendOrigin returns the origin unchanged', () => {
    expect(parseFrontendOrigin(' https://demo.mimmart.app ')).toBe('https://demo.mimmart.app');
  });
});
