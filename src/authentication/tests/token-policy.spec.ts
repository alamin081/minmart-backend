/**
 * B2 — token policy: the rule shared by JwtAuthGuard, the WebSocket
 * handshake and POST /auth/refresh.
 */

import {
  TOKEN_FORMAT_RETIRED,
  checkAccessToken,
  checkRefreshToken,
  legacySunsetPassed,
} from '../token-policy';
import { validateEnvironment } from '../../config/env.validation';

const SID = '7b1c5e2a-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-01T00:00:00Z');

describe('legacySunsetPassed', () => {
  it.each([[undefined], [null], [''], ['   ']])('unset (%p) → not passed: legacy still accepted', (raw) => {
    expect(legacySunsetPassed(raw as string | undefined, NOW)).toBe(false);
  });

  it('before the instant → not passed; at and after → passed', () => {
    expect(legacySunsetPassed('2026-11-01T00:00:01Z', NOW)).toBe(false);
    expect(legacySunsetPassed('2026-11-01T00:00:00Z', NOW)).toBe(true);
    expect(legacySunsetPassed('2026-10-31T23:59:59Z', NOW)).toBe(true);
  });

  it('honours a timezone offset', () => {
    // 2026-11-01T05:00+06:00 is 2026-10-31T23:00Z — already past at NOW.
    expect(legacySunsetPassed('2026-11-01T05:00:00+06:00', NOW)).toBe(true);
  });

  it('an unparseable value fails closed (startup validation normally prevents it)', () => {
    expect(legacySunsetPassed('next tuesday', NOW)).toBe(true);
  });
});

describe('checkAccessToken', () => {
  const modern = { sid: SID, typ: 'access' as const };

  it('accepts a modern access token, before and after the sunset', () => {
    expect(checkAccessToken(modern, false)).toEqual({ ok: true });
    expect(checkAccessToken(modern, true)).toEqual({ ok: true });
  });

  it.each([false, true])('refuses a refresh token presented as access (sunset passed: %p)', (sunset) => {
    expect(checkAccessToken({ sid: SID, typ: 'refresh' }, sunset)).toEqual({ ok: false, reason: 'Invalid token type' });
  });

  it.each([
    ['pre-B2 with sid (no typ)', { sid: SID }],
    ['pre-session (no sid, no typ)', {}],
    ['typ but no sid', { typ: 'access' as const }],
  ])('%s: accepted before the sunset, retired after', (_l, p) => {
    expect(checkAccessToken(p, false)).toEqual({ ok: true });
    expect(checkAccessToken(p, true)).toEqual({ ok: false, reason: TOKEN_FORMAT_RETIRED });
  });
});

describe('checkRefreshToken', () => {
  it('accepts a modern refresh token', () => {
    expect(checkRefreshToken({ sid: SID, typ: 'refresh' }, true)).toEqual({ ok: true });
  });

  it.each([false, true])('refuses an access token presented as refresh (sunset passed: %p)', (sunset) => {
    expect(checkRefreshToken({ sid: SID, typ: 'access' }, sunset)).toEqual({ ok: false, reason: 'Invalid token type' });
  });

  it('legacy (no sid): allowed before the sunset, retired after', () => {
    expect(checkRefreshToken({}, false)).toEqual({ ok: true });
    expect(checkRefreshToken({}, true)).toEqual({ ok: false, reason: TOKEN_FORMAT_RETIRED });
  });
});

describe('validateEnvironment — LEGACY_TOKEN_SUNSET_AT', () => {
  const base = { DB_HOST: 'h', DB_PORT: '5433', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd' };

  it.each([[undefined], [''], ['2026-11-06'], ['2026-11-06T00:00:00+06:00'], ['2026-11-06T00:00:00Z'], ['2026-11-06T00:00:00.000Z']])(
    'accepts %p',
    (v) => {
      expect(() => validateEnvironment({ ...base, LEGACY_TOKEN_SUNSET_AT: v })).not.toThrow();
    },
  );

  it.each([['next tuesday'], ['06/11/2026'], ['2026-13-45'], ['2026-11-06 00:00']])('refuses to start with %p', (v) => {
    expect(() => validateEnvironment({ ...base, LEGACY_TOKEN_SUNSET_AT: v })).toThrow(/LEGACY_TOKEN_SUNSET_AT/);
  });
});
