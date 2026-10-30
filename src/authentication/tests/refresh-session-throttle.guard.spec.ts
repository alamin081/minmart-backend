/**
 * B6 — per-session refresh throttle (RefreshSessionThrottleGuard).
 * Real JwtService signing/verification and the real in-memory throttler
 * storage; only the request/response are hand-built.
 */

import { ExecutionContext, HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { RefreshSessionThrottleGuard, REFRESH_RATE_LIMITED } from '../refresh-session-throttle.guard';

const REFRESH_SECRET = 'refresh-secret-for-tests';
const ACCESS_SECRET = 'access-secret-for-tests';
const jwt = new JwtService();
const sign = (payload: object, secret = REFRESH_SECRET, expiresIn: string | number = '7d') =>
  jwt.signAsync(payload, { secret, expiresIn } as never);

function setup(env: Record<string, string | undefined> = {}) {
  const storage = new ThrottlerStorageService();
  const config = { get: (k: string) => ({ JWT_REFRESH_SECRET: REFRESH_SECRET, ...env })[k] };
  const guard = new RefreshSessionThrottleGuard(jwt, config as never, storage);
  const run = async (opts: { body?: string; cookie?: string }) => {
    const headers: Record<string, string> = {};
    const req = { body: opts.body ? { refresh_token: opts.body } : {}, cookies: opts.cookie ? { mm_rt: opts.cookie } : {} };
    const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
    const ctx = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as unknown as ExecutionContext;
    try {
      return { ok: await guard.canActivate(ctx), headers };
    } catch (e) {
      return { error: e as HttpException, headers };
    }
  };
  return { run, storage };
}

afterEach(() => jest.useRealTimers());

describe('RefreshSessionThrottleGuard', () => {
  it('allows 10 refreshes per session per minute; the 11th → 429 REFRESH_RATE_LIMITED with Retry-After', async () => {
    const t = setup();
    const token = await sign({ sub: 1, sid: 'sid-A', typ: 'refresh' });
    for (let i = 0; i < 10; i++) expect((await t.run({ body: token })).ok).toBe(true);
    const r = await t.run({ body: token });
    expect(r.error?.getStatus()).toBe(429);
    expect(r.error?.message).toBe(REFRESH_RATE_LIMITED);
    expect(Number(r.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
    expect(Number(r.headers['Retry-After'])).toBeLessThanOrEqual(60);
  });

  it('another session is unaffected', async () => {
    const t = setup();
    const a = await sign({ sub: 1, sid: 'sid-A' });
    const b = await sign({ sub: 1, sid: 'sid-B' });
    for (let i = 0; i < 11; i++) await t.run({ body: a });
    expect((await t.run({ body: b })).ok).toBe(true);
  });

  it("a FORGED token carrying the victim's sid is never counted against the victim", async () => {
    const t = setup();
    const forged = await sign({ sub: 9, sid: 'victim-sid' }, 'attacker-secret');
    for (let i = 0; i < 50; i++) expect((await t.run({ body: forged })).ok).toBe(true);
    const real = await sign({ sub: 1, sid: 'victim-sid' });
    for (let i = 0; i < 10; i++) expect((await t.run({ body: real })).ok).toBe(true); // full allowance left
  });

  it('an access token (other secret) or an expired refresh token gives no per-session key', async () => {
    const t = setup();
    const access = await sign({ sub: 1, sid: 'sid-C', typ: 'access' }, ACCESS_SECRET);
    const expired = await jwt.signAsync({ sub: 1, sid: 'sid-C', exp: Math.floor(Date.now() / 1000) - 10 }, { secret: REFRESH_SECRET });
    for (let i = 0; i < 20; i++) {
      expect((await t.run({ body: access })).ok).toBe(true);
      expect((await t.run({ body: expired })).ok).toBe(true);
    }
  });

  it('garbage / no token passes (the IP limit and the refresh itself handle it)', async () => {
    const t = setup();
    for (let i = 0; i < 20; i++) {
      expect((await t.run({ body: 'not-a-jwt' })).ok).toBe(true);
      expect((await t.run({})).ok).toBe(true);
    }
  });

  it('the mm_rt cookie is keyed too (cookie transport)', async () => {
    const t = setup();
    const token = await sign({ sub: 1, sid: 'sid-D' });
    for (let i = 0; i < 10; i++) await t.run({ cookie: token });
    expect((await t.run({ cookie: token })).error?.getStatus()).toBe(429);
  });

  it('limit and window come from REFRESH_SESSION_LIMIT / REFRESH_SESSION_TTL_SECONDS', async () => {
    const t = setup({ REFRESH_SESSION_LIMIT: '3', REFRESH_SESSION_TTL_SECONDS: '5' });
    const token = await sign({ sub: 1, sid: 'sid-E' });
    for (let i = 0; i < 3; i++) expect((await t.run({ body: token })).ok).toBe(true);
    const r = await t.run({ body: token });
    expect(r.error?.getStatus()).toBe(429);
    expect(Number(r.headers['Retry-After'])).toBeLessThanOrEqual(5);
  });

  it('invalid limit values fall back to the default of 10', async () => {
    const t = setup({ REFRESH_SESSION_LIMIT: 'abc' });
    const token = await sign({ sub: 1, sid: 'sid-F' });
    for (let i = 0; i < 10; i++) expect((await t.run({ body: token })).ok).toBe(true);
    expect((await t.run({ body: token })).error?.getStatus()).toBe(429);
  });
});
