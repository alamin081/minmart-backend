/**
 * ============================================================
 * B7b-2 — the login path's security events
 * ============================================================
 *
 * LoginAttempt.fail() now reports the phone's failure count; login emits
 * AUTH_LOGIN_FAILURE_SPIKE exactly at 10 / 25 / 50 and AUTH_LOGIN_SUCCEEDED
 * (with the new session id) after a successful sign-in. Emitting can
 * never change or break a login, and no payload carries the phone number.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { UnauthorizedException } from '@nestjs/common';
import { LoginAttemptsService, MemoryAttemptStore } from '../login-attempts.service';
import { AuthenticationService } from '../authentication.service';
import {
  AUTH_LOGIN_FAILURE_SPIKE,
  AUTH_LOGIN_SUCCEEDED,
  FAILURE_ALERT_THRESHOLDS,
} from '../security-events';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const PHONE = '01990000920';
const IP = '203.0.113.66';
const config = { get: (k: string) => (k === 'JWT_SECRET' ? 'test-jwt-secret' : undefined) } as never;

class NoSleep extends LoginAttemptsService {
  protected sleep(): Promise<void> {
    return Promise.resolve();
  }
}

async function failCount(svc: LoginAttemptsService, ip = IP): Promise<number> {
  const a = await svc.begin(PHONE, ip);
  try {
    return await a.fail();
  } finally {
    await a.release();
  }
}

// ═══════════════════════════════════════════════════════════════
describe('LoginAttempt.fail() returns the failure count', () => {
  it('memory store: 1, 2, 3 … per phone, across IPs', async () => {
    const svc = new NoSleep(null, config, new MemoryAttemptStore());
    expect(await failCount(svc, '198.51.100.1')).toBe(1);
    expect(await failCount(svc, '198.51.100.2')).toBe(2);
    expect(await failCount(svc, '198.51.100.3')).toBe(3);
  });

  it('a success resets it', async () => {
    const svc = new NoSleep(null, config, new MemoryAttemptStore());
    await failCount(svc);
    const ok = await svc.begin(PHONE, IP);
    await ok.succeed();
    await ok.release();
    expect(await failCount(svc)).toBe(1);
  });

  it('Redis store: the {delay, count} reply is read', async () => {
    const client = { status: 'ready', eval: jest.fn(async (s: string) => (s.includes('HINCRBY') ? [2_000, 7] : [1, 0])), del: jest.fn() };
    expect(await failCount(new NoSleep(client as never, config))).toBe(7);
  });

  it('Redis store: a legacy bare-number reply (old script still cached) still applies its delay, count unknown → 0', async () => {
    const client = { status: 'ready', eval: jest.fn(async (s: string) => (s.includes('HINCRBY') ? 2_000 : [1, 0])), del: jest.fn() };
    expect(await failCount(new NoSleep(client as never, config))).toBe(0);
  });

  it('Redis failing mid-fail: memory takes over and still counts', async () => {
    const client = { status: 'ready', eval: jest.fn(async (s: string) => (s.includes('HINCRBY') ? Promise.reject(new Error('down')) : [1, 0])), del: jest.fn() };
    const svc = new NoSleep(client as never, config, new MemoryAttemptStore());
    expect(await failCount(svc)).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════
function buildAuth(opts: { found?: boolean; passwordOk?: boolean } = {}) {
  const emitter = { emit: jest.fn() };
  const user = { id: 33, phone: PHONE, full_name: 'QA', email: null, password: 'stored-hash', role: Role.USER, status: AccountStatus.ACTIVE };
  const hashing = {
    comparePassword: jest.fn().mockResolvedValue(opts.passwordOk ?? true),
    hashpassword: jest.fn().mockResolvedValue('$2b$10$dummy'),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed'), decode: jest.fn().mockReturnValue({ sid: 'sess-uuid-1' }) };
  const service = new AuthenticationService(
    { findByPhone: jest.fn().mockResolvedValue(opts.found === false ? null : user) } as never,
    hashing as never,
    jwt as never,
    { get: (k: string) => ({ JWT_SECRET: 'a', JWT_REFRESH_SECRET: 'r' } as Record<string, string>)[k] } as never,
    { sendWelcomeEmail: jest.fn() } as never,
    emitter as never,
    { createSession: jest.fn().mockResolvedValue(undefined) } as never,
    { blacklistToken: jest.fn() } as never,
    { setOwnPassword: jest.fn() } as never,
    new NoSleep(null, config, new MemoryAttemptStore()),
  );
  const login = (ip = IP) => service.login({ phone: PHONE, password: 'guess' } as never, 'Chrome 130 on Windows', ip);
  const spikes = () => emitter.emit.mock.calls.filter((c) => c[0] === AUTH_LOGIN_FAILURE_SPIKE).map((c) => c[1]);
  return { service, emitter, hashing, jwt, login, spikes };
}

describe('AuthenticationService.login — failure spike events', () => {
  it('thresholds are 10, 25, 50', () => expect(FAILURE_ALERT_THRESHOLDS).toEqual([10, 25, 50]));

  it('60 failures emit exactly three events, at 10, 25 and 50 — not on every failure', async () => {
    const t = buildAuth({ passwordOk: false });
    for (let i = 0; i < 60; i++) await expect(t.login(`198.51.100.${i % 200}`)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.spikes().map((e) => e.failures)).toEqual([10, 25, 50]);
    expect(t.spikes()[0]).toMatchObject({ userId: 33, ipAddress: expect.any(String), at: expect.any(Date) });
  });

  it('an unknown phone: userId null (no enumeration in the response; the alert still fires)', async () => {
    const t = buildAuth({ found: false });
    for (let i = 0; i < 10; i++) await t.login().catch(() => undefined);
    expect(t.spikes()).toEqual([expect.objectContaining({ userId: null, failures: 10 })]);
  });

  it('no payload ever carries the phone number or the password', async () => {
    const t = buildAuth({ passwordOk: false });
    for (let i = 0; i < 10; i++) await t.login().catch(() => undefined);
    t.hashing.comparePassword.mockResolvedValue(true);
    await t.login();
    const all = JSON.stringify(t.emitter.emit.mock.calls);
    expect(all).not.toContain(PHONE);
    expect(all).not.toContain('guess');
  });

  it('an emitter that throws does not change the 401', async () => {
    const t = buildAuth({ passwordOk: false });
    t.emitter.emit.mockImplementation(() => { throw new Error('listener exploded'); });
    for (let i = 0; i < 10; i++) await expect(t.login()).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('AuthenticationService.login — success event', () => {
  it('emitted once with the user id, the new session id, device and IP', async () => {
    const t = buildAuth();
    await t.login();
    const calls = t.emitter.emit.mock.calls.filter((c) => c[0] === AUTH_LOGIN_SUCCEEDED);
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({ userId: 33, sessionId: 'sess-uuid-1', deviceInfo: 'Chrome 130 on Windows', ipAddress: IP, at: expect.any(Date) });
  });

  it('not emitted for a failed login', async () => {
    const t = buildAuth({ passwordOk: false });
    await t.login().catch(() => undefined);
    expect(t.emitter.emit.mock.calls.some((c) => c[0] === AUTH_LOGIN_SUCCEEDED)).toBe(false);
  });

  it('an undecodable token → sessionId null, login still succeeds', async () => {
    const t = buildAuth();
    t.jwt.decode.mockImplementation(() => { throw new Error('bad token'); });
    await expect(t.login()).resolves.toMatchObject({ message: 'Login successful' });
    expect(t.emitter.emit.mock.calls.find((c) => c[0] === AUTH_LOGIN_SUCCEEDED)?.[1].sessionId).toBeNull();
  });

  it('an emitter that throws does not break a successful login', async () => {
    const t = buildAuth();
    t.emitter.emit.mockImplementation(() => { throw new Error('listener exploded'); });
    await expect(t.login()).resolves.toMatchObject({ message: 'Login successful', access_token: expect.any(String) });
  });
});
