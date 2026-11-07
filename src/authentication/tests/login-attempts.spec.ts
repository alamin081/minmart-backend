/**
 * ============================================================
 * B7 — login progressive delay (07 §9.2–9.6, decision B7-4 option A)
 * ============================================================
 *
 * The delay applies to failure responses; a correct password is never
 * delayed or refused because of anyone else's failures; one attempt at
 * a time per (phone, IP); counters hashed; Redis falls back to memory.
 * Sleeps are recorded, not waited.
 */

jest.mock('@nestjs/cache-manager', () => ({
  CACHE_MANAGER: 'CACHE_MANAGER',
  CacheModule: { register: () => ({ module: class CacheModuleStub {} }) },
}));

import { ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  LOGIN_FAILURE_WINDOW_MS,
  LoginAttemptsService,
  LoginRateLimitedException,
  MEMORY_MAX_ENTRIES,
  MemoryAttemptStore,
  failureDelayMs,
} from '../login-attempts.service';
import { AuthenticationService } from '../authentication.service';
import { AuthenticationModule } from '../authentication.module';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const PHONE = '01990000920';
const OTHER_PHONE = '01990000921';
const ATTACKER_IP = '203.0.113.66';
const OWNER_IP = '198.51.100.7';
const config = { get: (k: string) => (k === 'JWT_SECRET' ? 'test-jwt-secret' : undefined) } as never;

/** Records every delay instead of waiting; a held sleep can be released by hand. */
class TestAttempts extends LoginAttemptsService {
  readonly slept: number[] = [];
  hold = false;
  private waiters: Array<() => void> = [];
  protected sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    if (!this.hold) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }
  releaseSleeps() {
    this.waiters.splice(0).forEach((r) => r());
  }
}

function attempts(opts: { client?: unknown; memory?: MemoryAttemptStore } = {}) {
  return new TestAttempts((opts.client ?? null) as never, config, opts.memory);
}

/** One full failed attempt through the gate. */
async function failOnce(svc: LoginAttemptsService, phone = PHONE, ip = ATTACKER_IP) {
  const a = await svc.begin(phone, ip);
  try {
    await a.fail();
  } finally {
    await a.release();
  }
}

// ═══════════════════════════════════════════════════════════════
describe('failureDelayMs — 1, 2, 4, 8, then capped at 15 s', () => {
  it.each([
    [1, 1_000], [2, 2_000], [3, 4_000], [4, 8_000], [5, 15_000], [6, 15_000], [50, 15_000], [10_000, 15_000],
  ])('failure #%p → %p ms', (n, ms) => expect(failureDelayMs(n)).toBe(ms));
});

describe('LoginAttemptsService (memory store)', () => {
  it('progressive: consecutive failures wait 1, 2, 4, 8, 15, 15 s (07 §9.4)', async () => {
    const svc = attempts();
    for (let i = 0; i < 6; i++) await failOnce(svc);
    expect(svc.slept).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
  });

  it('the count is per phone number, across IPs', async () => {
    const svc = attempts();
    await failOnce(svc, PHONE, '203.0.113.1');
    await failOnce(svc, PHONE, '203.0.113.2');
    await failOnce(svc, PHONE, '203.0.113.3');
    await failOnce(svc, OTHER_PHONE, '203.0.113.1');
    expect(svc.slept).toEqual([1_000, 2_000, 4_000, 1_000]);
  });

  it('account-lock DoS (07 §9.3): after many failures by a stranger, the owner with the correct password is not delayed or refused', async () => {
    const svc = attempts();
    for (let i = 0; i < 20; i++) await failOnce(svc, PHONE, ATTACKER_IP);
    const slept = svc.slept.length;

    const owner = await svc.begin(PHONE, OWNER_IP); // not refused
    await owner.succeed();
    await owner.release();
    expect(svc.slept).toHaveLength(slept); // no delay for the success
  });

  it('even while the attacker\'s failure is being delayed, the owner on another IP gets through', async () => {
    const svc = attempts();
    svc.hold = true;
    const attacker = await svc.begin(PHONE, ATTACKER_IP);
    const pending = attacker.fail(); // held in its delay

    const owner = await svc.begin(PHONE, OWNER_IP);
    await owner.succeed();
    await owner.release();

    svc.releaseSleeps();
    await pending;
    await attacker.release();
  });

  it('concurrency: a parallel attempt from the same (phone, IP) gets 429 with Retry-After, it cannot skip the delay', async () => {
    const svc = attempts();
    svc.hold = true;
    const first = await svc.begin(PHONE, ATTACKER_IP);
    const delayed = first.fail();

    const err = await svc.begin(PHONE, ATTACKER_IP).catch((e) => e);
    expect(err).toBeInstanceOf(LoginRateLimitedException);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toMatchObject({ message: 'LOGIN_RATE_LIMITED' });
    expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(err.retryAfterSeconds).toBeLessThanOrEqual(2); // 1 s delay + 1 s margin

    svc.releaseSleeps();
    await delayed;
    await first.release();
    // Sequential attempts after the delayed answer are allowed again.
    await expect(svc.begin(PHONE, ATTACKER_IP)).resolves.toBeDefined();
  });

  it('concurrency: while an attempt is still being evaluated (before its outcome), a parallel one from the pair is 429', async () => {
    const svc = attempts();
    const inFlight = await svc.begin(PHONE, ATTACKER_IP);
    await expect(svc.begin(PHONE, ATTACKER_IP)).rejects.toBeInstanceOf(LoginRateLimitedException);
    await inFlight.release();
    await expect(svc.begin(PHONE, ATTACKER_IP)).resolves.toBeDefined();
  });

  it('a 100-request burst from one pair: exactly one is evaluated, the rest are 429', async () => {
    const svc = attempts();
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => svc.begin(PHONE, ATTACKER_IP)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(99);
  });

  it('a successful login resets the count (07 §9.5)', async () => {
    const svc = attempts();
    await failOnce(svc);
    await failOnce(svc);
    const ok = await svc.begin(PHONE, ATTACKER_IP);
    await ok.succeed();
    await ok.release();
    await failOnce(svc);
    expect(svc.slept).toEqual([1_000, 2_000, 1_000]);
  });

  it(`the count expires ${LOGIN_FAILURE_WINDOW_MS / 60_000} min after the most recent failure`, async () => {
    let now = 1_000_000;
    const svc = attempts({ memory: new MemoryAttemptStore(() => now) });
    await failOnce(svc);
    now += 5_000;
    await failOnce(svc);
    now += LOGIN_FAILURE_WINDOW_MS - 1;
    await failOnce(svc); // still inside the window (measured from the last failure)
    now += LOGIN_FAILURE_WINDOW_MS + 1;
    await failOnce(svc); // window passed → starts again
    expect(svc.slept).toEqual([1_000, 2_000, 4_000, 1_000]);
  });

  it('keys are HMAC hashes: no raw phone number or IP is stored (07 §9.6)', async () => {
    const memory = new MemoryAttemptStore();
    const svc = attempts({ memory });
    const a = await svc.begin(PHONE, ATTACKER_IP);
    await a.fail();
    const keys = [...memory.entries.keys()].join(' ');
    expect(keys).not.toContain(PHONE);
    expect(keys).not.toContain(PHONE.slice(1));
    expect(keys).not.toContain(ATTACKER_IP);
    for (const k of memory.entries.keys()) expect(k).toMatch(/^login:(fail|gate|ipfail):[0-9a-f]{64}$/);
    await a.release();
  });

  it('the hash is keyed by JWT_SECRET: another secret gives other keys', async () => {
    const m1 = new MemoryAttemptStore();
    const m2 = new MemoryAttemptStore();
    await failOnce(new TestAttempts(null, config, m1));
    await failOnce(new TestAttempts(null, { get: () => 'another-secret' } as never, m2));
    expect([...m1.entries.keys()]).not.toEqual([...m2.entries.keys()]);
  });

  it(`memory never grows past ${MEMORY_MAX_ENTRIES} entries`, async () => {
    const memory = new MemoryAttemptStore();
    const svc = attempts({ memory });
    for (let i = 0; i < MEMORY_MAX_ENTRIES + 50; i++) {
      const a = await svc.begin(`0199${String(i).padStart(7, '0')}`, ATTACKER_IP);
      // in flight: each holds one gate entry
      void a;
    }
    expect(memory.entries.size).toBeLessThanOrEqual(MEMORY_MAX_ENTRIES);
  });
});

describe('LoginAttemptsService — Redis unavailable or failing (07 §9.7, §11.4)', () => {
  const quiet = () => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  afterEach(() => jest.restoreAllMocks());

  it('client not ready: Redis is not tried; memory enforces the same policy', async () => {
    const client = { status: 'reconnecting', eval: jest.fn(), del: jest.fn() };
    const svc = attempts({ client });
    await failOnce(svc);
    await failOnce(svc);
    expect(client.eval).not.toHaveBeenCalled();
    expect(svc.slept).toEqual([1_000, 2_000]);
  });

  it('Redis errors (down, timeout, OOM under noeviction): falls back to memory; login keeps working; no 500', async () => {
    const warn = quiet();
    const client = { status: 'ready', eval: jest.fn().mockRejectedValue(new Error('OOM command not allowed')), del: jest.fn().mockRejectedValue(new Error('x')) };
    const svc = attempts({ client });
    await failOnce(svc);
    await failOnce(svc);
    expect(svc.slept).toEqual([1_000, 2_000]);
    const ok = await svc.begin(PHONE, OWNER_IP);
    await ok.succeed();
    await ok.release();
    // The fallback is logged, without the key, phone or IP.
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('counting in memory');
    expect(logged).not.toContain(PHONE);
    expect(logged).not.toContain(ATTACKER_IP);
  });

  it('Redis ready: the Lua scripts get hashed keys only, never the phone or IP', async () => {
    const client = {
      status: 'ready',
      eval: jest.fn(async (script: string) => (script.includes('HINCRBY') ? 1000 : [1, 0])),
      del: jest.fn().mockResolvedValue(1),
    };
    const svc = attempts({ client });
    await failOnce(svc);
    const args = JSON.stringify([...client.eval.mock.calls.map((c) => c.slice(1)), ...client.del.mock.calls]);
    expect(args).not.toContain(PHONE);
    expect(args).not.toContain(ATTACKER_IP);
    expect(svc.slept).toEqual([1_000]);
  });

  it('Redis refuses the gate: 429 with the wait Redis reported', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue([0, 3_200]), del: jest.fn() };
    const err = await attempts({ client }).begin(PHONE, ATTACKER_IP).catch((e) => e);
    expect(err).toBeInstanceOf(LoginRateLimitedException);
    expect(err.retryAfterSeconds).toBe(4);
  });

  it('if no store can count a failure, the 401 still comes back (after the base delay), never a 500', async () => {
    quiet();
    const memory = new MemoryAttemptStore();
    jest.spyOn(memory, 'fail').mockRejectedValue(new Error('broken'));
    const client = { status: 'ready', eval: jest.fn(async (s: string) => (s.includes('HINCRBY') ? Promise.reject(new Error('down')) : [1, 0])), del: jest.fn() };
    const svc = attempts({ client, memory });
    await expect(failOnce(svc)).resolves.toBeUndefined();
    expect(svc.slept).toEqual([1_000]);
  });
});

// ═══════════════════════════════════════════════════════════════
// Through AuthenticationService.login
// ═══════════════════════════════════════════════════════════════

function user(over: Partial<{ status: AccountStatus }> = {}) {
  return { id: 33, phone: PHONE, full_name: 'QA', email: null, password: 'stored-hash', role: Role.USER, status: AccountStatus.ACTIVE, ...over };
}

function buildAuth(opts: { found?: boolean; passwordOk?: boolean; status?: AccountStatus } = {}) {
  const loginAttempts = attempts();
  const usersService = { findByPhone: jest.fn().mockResolvedValue(opts.found === false ? null : user({ status: opts.status })) };
  const hashing = {
    comparePassword: jest.fn().mockResolvedValue(opts.passwordOk ?? true),
    hashpassword: jest.fn().mockResolvedValue('$2b$10$dummy'),
  };
  const sessionsService = { createSession: jest.fn().mockResolvedValue(undefined) };
  const service = new AuthenticationService(
    usersService as never,
    hashing as never,
    { signAsync: jest.fn().mockResolvedValue('signed') } as never,
    { get: (k: string) => ({ JWT_SECRET: 'a', JWT_REFRESH_SECRET: 'r' } as Record<string, string>)[k] } as never,
    { sendWelcomeEmail: jest.fn() } as never,
    { emit: jest.fn() } as never,
    sessionsService as never,
    { blacklistToken: jest.fn() } as never,
    { setOwnPassword: jest.fn() } as never,
    loginAttempts,
  );
  const login = (ip = ATTACKER_IP) => service.login({ phone: PHONE, password: 'guess' } as never, 'ua', ip);
  return { service, loginAttempts, usersService, hashing, sessionsService, login };
}

describe('AuthenticationService.login with the progressive delay', () => {
  it('wrong password → delayed 401', async () => {
    const t = buildAuth({ passwordOk: false });
    await expect(t.login()).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.loginAttempts.slept).toEqual([1_000]);
    expect(t.sessionsService.createSession).not.toHaveBeenCalled();
  });

  it('no enumeration: an unknown phone gets the same message, the same delay and a bcrypt compare', async () => {
    const known = buildAuth({ passwordOk: false });
    const unknown = buildAuth({ found: false, passwordOk: true }); // even a "matching" dummy compare cannot log in
    const e1 = await known.login().catch((e) => e);
    const e2 = await unknown.login().catch((e) => e);
    expect(e2.constructor).toBe(e1.constructor);
    expect(e2.getResponse()).toEqual(e1.getResponse());
    expect(unknown.loginAttempts.slept).toEqual(known.loginAttempts.slept);
    expect(unknown.hashing.comparePassword).toHaveBeenCalledTimes(1);
    expect(unknown.sessionsService.createSession).not.toHaveBeenCalled();
  });

  it('the dummy hash is made once per process, not per request', async () => {
    const t = buildAuth({ found: false });
    await t.login().catch(() => undefined);
    await t.login('203.0.113.9').catch(() => undefined);
    expect(t.hashing.hashpassword).toHaveBeenCalledTimes(1);
  });

  it('no enumeration of account status: a suspended account with a WRONG password is 401, not 403', async () => {
    const t = buildAuth({ status: AccountStatus.SUSPENDED, passwordOk: false });
    await expect(t.login()).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a suspended / inactive account with the RIGHT password still gets its 403, and no session', async () => {
    for (const status of [AccountStatus.SUSPENDED, AccountStatus.INACTIVE]) {
      const t = buildAuth({ status });
      await expect(t.login()).rejects.toBeInstanceOf(ForbiddenException);
      expect(t.sessionsService.createSession).not.toHaveBeenCalled();
      expect(t.loginAttempts.slept).toEqual([]);
    }
  });

  it('correct password: no delay, session opened, gate released for the next login', async () => {
    const t = buildAuth();
    await expect(t.login()).resolves.toMatchObject({ message: 'Login successful' });
    await expect(t.login()).resolves.toMatchObject({ message: 'Login successful' });
    expect(t.loginAttempts.slept).toEqual([]);
  });

  it('owner on another IP logs in immediately while an attacker\'s failures are being delayed', async () => {
    const t = buildAuth({ passwordOk: false });
    t.loginAttempts.hold = true;
    const attack = t.login(ATTACKER_IP).catch((e) => e);
    await new Promise((r) => setImmediate(r));

    t.hashing.comparePassword.mockResolvedValue(true);
    await expect(t.login(OWNER_IP)).resolves.toMatchObject({ message: 'Login successful' });

    t.loginAttempts.releaseSleeps();
    expect(await attack).toBeInstanceOf(UnauthorizedException);
  });

  it('a database error during login releases the gate (no stuck 429)', async () => {
    const t = buildAuth();
    t.usersService.findByPhone.mockRejectedValueOnce(new Error('db down'));
    await expect(t.login()).rejects.toThrow('db down');
    await expect(t.login()).resolves.toMatchObject({ message: 'Login successful' });
  });
});

describe('wiring', () => {
  it('AuthenticationModule provides LoginAttemptsService (production never uses the optional fallback)', () => {
    const providers = Reflect.getMetadata('providers', AuthenticationModule) as unknown[];
    expect(providers).toContain(LoginAttemptsService);
  });

  it('Nest injects the module\'s LoginAttemptsService into AuthenticationService', async () => {
    const shared = attempts();
    const ref = await Test.createTestingModule({
      providers: [AuthenticationService, { provide: LoginAttemptsService, useValue: shared }],
    })
      // Every other collaborator is a stub; only the injection is under test.
      .useMocker(() => ({ get: () => undefined }))
      .compile();
    const svc = ref.get(AuthenticationService);
    expect((svc as unknown as { loginAttempts: unknown }).loginAttempts).toBe(shared);
  });
});
