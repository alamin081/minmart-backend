/**
 * AUTH-2 — per-IP cap on FAILED logins (LoginAttemptsService), the
 * account-key normalisation, and the forwarded-header helpers.
 */

import { Request } from 'express';
import { LoginAttemptsService, LoginRateLimitedException, MemoryAttemptStore } from '../login-attempts.service';
import { normalizeAccountValue } from '../account-rate-limit.guard';
import { RATE_LIMITS, limitOf } from '../../config/rate-limits';
import {
  normalizeIp,
  parseClientIpSource,
  resolveClientIp,
  sanitizeForwardedHeaders,
  TrustFn,
} from '../../common/http/client-ip';

class NoSleep extends LoginAttemptsService {
  protected sleep(): Promise<void> {
    return Promise.resolve();
  }
}

const attempts = () => new NoSleep(null, undefined, new MemoryAttemptStore());
const phone = (i: number) => `0171${String(1000000 + i)}`;

async function fail(svc: LoginAttemptsService, p: string, ip: string) {
  const a = await svc.begin(p, ip);
  await a.fail();
  await a.release();
}

describe('AUTH-2: failed logins per IP (default 100 per 15 min)', () => {
  it('default limit and window', () => {
    expect(limitOf(RATE_LIMITS.loginIpFailures, {})).toBe(100);
    expect(RATE_LIMITS.loginIpFailures.ttlMs).toBe(15 * 60_000);
  });

  it('one IP trying many phone numbers is stopped after 100 failures; another IP is not', async () => {
    const svc = attempts();
    for (let i = 0; i < 100; i++) await fail(svc, phone(i), '198.51.100.9');

    const err = await svc.begin(phone(500), '198.51.100.9').catch((e) => e);
    expect(err).toBeInstanceOf(LoginRateLimitedException);
    expect(err.getStatus()).toBe(429);
    expect(err.retryAfterSeconds).toBeGreaterThan(0);
    expect(err.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);

    const other = await svc.begin(phone(500), '198.51.100.10');
    await other.release();
  });

  it('successful logins behind a shared CGNAT address never count', async () => {
    const svc = attempts();
    for (let i = 0; i < 500; i++) {
      const a = await svc.begin(phone(i), '103.230.104.10');
      await a.succeed();
      await a.release();
    }
    const next = await svc.begin(phone(999), '103.230.104.10');
    await next.release();
  });

  it('repeated wrong passwords for ONE phone are slowed by the per-phone delay (B7), never locked', async () => {
    const svc = attempts();
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = await svc.begin(phone(1), '198.51.100.20');
      counts.push(await a.fail());
      await a.release();
    }
    expect(counts).toEqual([1, 2, 3, 4, 5]);
    // the owner with the right password from elsewhere is never refused
    const owner = await svc.begin(phone(1), '203.0.113.200');
    await owner.succeed();
    await owner.release();
  });

  it('the env override is honoured (LOGIN_IP_FAILURE_LIMIT)', async () => {
    process.env.LOGIN_IP_FAILURE_LIMIT = '3';
    try {
      const svc = attempts();
      for (let i = 0; i < 3; i++) await fail(svc, phone(i), '198.51.100.30');
      await expect(svc.begin(phone(9), '198.51.100.30')).rejects.toBeInstanceOf(LoginRateLimitedException);
    } finally {
      delete process.env.LOGIN_IP_FAILURE_LIMIT;
    }
  });

  it('an unknown client IP is not counted (it would join every such request into one bucket)', async () => {
    process.env.LOGIN_IP_FAILURE_LIMIT = '1';
    try {
      const svc = attempts();
      await fail(svc, phone(1), 'unknown');
      const a = await svc.begin(phone(2), 'unknown');
      await a.release();
    } finally {
      delete process.env.LOGIN_IP_FAILURE_LIMIT;
    }
  });

  it('the IP counter key is an HMAC, no raw IP', async () => {
    const store = new MemoryAttemptStore();
    const svc = new NoSleep(null, undefined, store);
    await fail(svc, phone(1), '198.51.100.40');
    const keys = [...store.entries.keys()];
    expect(keys.some((k) => k.startsWith('login:ipfail:'))).toBe(true);
    for (const k of keys) expect(k).not.toContain('198.51.100.40');
  });
});

describe('AUTH-2: account values for per-account limits', () => {
  it('phone: every spelling of one number is one key', () => {
    const want = '1712345670';
    for (const v of ['01712345670', '+8801712345670', '8801712345670', ' 01712-345670 ']) expect(normalizeAccountValue('phone', v)).toBe(want);
  });

  it('e-mail: trimmed, lower-cased', () => {
    expect(normalizeAccountValue('email', ' Karim@Example.COM ')).toBe('karim@example.com');
  });

  it('missing or non-string: not counted', () => {
    for (const v of [undefined, null, 5, '', '   ', {}]) expect(normalizeAccountValue('phone', v)).toBeUndefined();
  });
});

describe('AUTH-2: forwarded-header helpers', () => {
  const trustLoopbackAndPrivate: TrustFn = (addr) => /^(127\.|::1$|::ffff:127\.|172\.18\.|::ffff:172\.18\.|fd)/.test(addr);

  it('normalizeIp', () => {
    expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIp('2001:DB8::1')).toBe('2001:db8::1');
    expect(normalizeIp('203.0.113.5')).toBe('203.0.113.5');
  });

  it('resolveClientIp reports IPv4-mapped sockets as IPv4', () => {
    expect(resolveClientIp({ ip: '::ffff:172.18.0.1' } as Request)).toBe('172.18.0.1');
    expect(resolveClientIp({ socket: {} } as unknown as Request)).toBe('unknown');
  });

  it('CLIENT_IP_SOURCE: default cf-connecting-ip, refuses anything else', () => {
    expect(parseClientIpSource(undefined)).toBe('cf-connecting-ip');
    expect(parseClientIpSource('X-Forwarded-For')).toBe('x-forwarded-for');
    expect(() => parseClientIpSource('true')).toThrow('Invalid CLIENT_IP_SOURCE');
  });

  it('the Docker gateway as an IPv4-mapped peer is a trusted hop; its CF value wins over X-Forwarded-For', () => {
    const h: Record<string, string | undefined> = { 'cf-connecting-ip': '119.15.154.137', 'x-forwarded-for': '1.2.3.4', forwarded: 'for=1.2.3.4' };
    sanitizeForwardedHeaders(h, '::ffff:172.18.0.1', trustLoopbackAndPrivate, 'cf-connecting-ip');
    expect(h).toEqual({ 'cf-connecting-ip': '119.15.154.137', 'x-forwarded-for': '119.15.154.137' });
  });

  it('an IPv6 trusted peer without CF: X-Forwarded-For removed', () => {
    const h: Record<string, string | undefined> = { 'x-forwarded-for': '1.2.3.4' };
    sanitizeForwardedHeaders(h, '::1', trustLoopbackAndPrivate, 'cf-connecting-ip');
    expect(h['x-forwarded-for']).toBeUndefined();
  });

  it('an untrusted IPv6 peer: CF-Connecting-IP removed, X-Forwarded-For left for Express to ignore', () => {
    const h: Record<string, string | undefined> = { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '1.2.3.4' };
    sanitizeForwardedHeaders(h, '2001:db8::99', trustLoopbackAndPrivate, 'cf-connecting-ip');
    expect(h['cf-connecting-ip']).toBeUndefined();
  });

  it('a repeated header (array) is not a single IP', () => {
    const h: Record<string, string | string[] | undefined> = { 'cf-connecting-ip': ['1.2.3.4', '5.6.7.8'] };
    sanitizeForwardedHeaders(h, '127.0.0.1', trustLoopbackAndPrivate, 'cf-connecting-ip');
    expect(h['cf-connecting-ip']).toBeUndefined();
    expect(h['x-forwarded-for']).toBeUndefined();
  });
});

describe('AUTH-2: optional edge secret (EDGE_AUTH_SECRET)', () => {
  const trustAll: TrustFn = () => true;

  it('with the right secret, CF-Connecting-IP is believed and the secret header is removed', () => {
    const h: Record<string, string | undefined> = { 'cf-connecting-ip': '119.15.154.137', 'x-mm-edge-auth': 's3cret-value' };
    sanitizeForwardedHeaders(h, '172.18.0.1', trustAll, 'cf-connecting-ip', 's3cret-value');
    expect(h).toEqual({ 'cf-connecting-ip': '119.15.154.137', 'x-forwarded-for': '119.15.154.137' });
  });

  it('a host-local caller without (or with a wrong) secret cannot name an IP', () => {
    for (const presented of [undefined, '', 'guess']) {
      const h: Record<string, string | undefined> = { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '1.2.3.4', 'x-mm-edge-auth': presented };
      sanitizeForwardedHeaders(h, '172.18.0.1', trustAll, 'cf-connecting-ip', 's3cret-value');
      expect(h['cf-connecting-ip']).toBeUndefined();
      expect(h['x-forwarded-for']).toBeUndefined();
      expect(h['x-mm-edge-auth']).toBeUndefined();
    }
  });

  it('unset: not checked (default), but a stray secret header is still removed', () => {
    const h: Record<string, string | undefined> = { 'cf-connecting-ip': '119.15.154.137', 'x-mm-edge-auth': 'anything' };
    sanitizeForwardedHeaders(h, '172.18.0.1', trustAll, 'cf-connecting-ip');
    expect(h['x-forwarded-for']).toBe('119.15.154.137');
    expect(h['x-mm-edge-auth']).toBeUndefined();
  });
});
