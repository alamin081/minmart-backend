/**
 * B7b-1 — accurate Retry-After for a parallel login attempt.
 *
 * Before: a request arriving while another attempt from the same
 * (phone, IP) was still being evaluated got Retry-After: 30 (the
 * in-flight safety hold). Now it gets the next failure's delay plus the
 * 1 s margin — the longest the gate can actually stay closed — and the
 * progressive delays themselves are unchanged.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import {
  LoginAttemptsService,
  LoginRateLimitedException,
  MemoryAttemptStore,
} from '../login-attempts.service';

const config = { get: (k: string) => (k === 'JWT_SECRET' ? 'test-jwt-secret' : undefined) } as never;
const PHONE = '01990000920';
const IP = '203.0.113.66';

class Held extends LoginAttemptsService {
  readonly slept: number[] = [];
  hold = false;
  private waiters: Array<() => void> = [];
  protected sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    return this.hold ? new Promise((r) => this.waiters.push(r)) : Promise.resolve();
  }
  release() {
    this.waiters.splice(0).forEach((r) => r());
  }
}

async function retryAfter(svc: LoginAttemptsService): Promise<number> {
  const e = await svc.begin(PHONE, IP).catch((x) => x);
  expect(e).toBeInstanceOf(LoginRateLimitedException);
  return (e as LoginRateLimitedException).retryAfterSeconds;
}
async function failOnce(svc: LoginAttemptsService, ip = IP) {
  const a = await svc.begin(PHONE, ip);
  await a.fail();
  await a.release();
}

describe('memory store', () => {
  it('in flight, fresh phone: Retry-After 2 s (1 s first delay + 1 s margin), not 30 s', async () => {
    const svc = new Held(null, config);
    const inFlight = await svc.begin(PHONE, IP);
    expect(await retryAfter(svc)).toBe(2);
    await inFlight.release();
  });

  it('in flight after 3 failures from elsewhere: the 4th failure would wait 8 s → Retry-After 9', async () => {
    const svc = new Held(null, config);
    for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) await failOnce(svc, ip);
    const inFlight = await svc.begin(PHONE, IP);
    expect(await retryAfter(svc)).toBe(9);
    await inFlight.release();
  });

  it('in flight at the cap: Retry-After 16 (15 s + margin), never above the real hold', async () => {
    const svc = new Held(null, config);
    for (let i = 0; i < 6; i++) await failOnce(svc, `198.51.100.${i}`);
    const inFlight = await svc.begin(PHONE, IP);
    expect(await retryAfter(svc)).toBe(16);
    await inFlight.release();
  });

  it('during a failure delay the wait is exact (counts down)', async () => {
    let now = 1_000_000;
    const svc = new Held(null, config, new MemoryAttemptStore(() => now));
    svc.hold = true;
    const a = await svc.begin(PHONE, IP);
    const pending = a.fail(); // first failure: 1 s delay + 1 s margin = 2 s hold
    await Promise.resolve();
    expect(await retryAfter(svc)).toBe(2);
    now += 1_200;
    expect(await retryAfter(svc)).toBe(1); // 0.8 s left → rounds up to 1
    svc.release();
    await pending;
    await a.release();
    await expect(svc.begin(PHONE, IP)).resolves.toBeDefined(); // gate open right after the answer
  });

  it('never reports more than the remaining safety hold', async () => {
    let now = 1_000_000;
    const svc = new Held(null, config, new MemoryAttemptStore(() => now));
    for (let i = 0; i < 6; i++) await failOnce(svc, `198.51.100.${i}`);
    await svc.begin(PHONE, IP); // in flight, never finished (process died)
    now += 29_000; // 1 s of the 30 s hold left
    expect(await retryAfter(svc)).toBe(1);
  });

  it('progressive delays are unchanged: 1, 2, 4, 8, 15', async () => {
    const svc = new Held(null, config);
    for (let i = 0; i < 5; i++) await failOnce(svc);
    expect(svc.slept).toEqual([1_000, 2_000, 4_000, 8_000, 15_000]);
  });
});

describe('Redis store: the Lua script gets what it needs', () => {
  it('BEGIN receives the pair key, the phone key, and inFlight/base/cap/margin', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue([0, 2_000]), del: jest.fn() };
    const svc = new Held(client as never, config);
    expect(await retryAfter(svc)).toBe(2);
    const [script, numKeys, pair, phone, ...argv] = client.eval.mock.calls[0];
    expect(script).toContain("'st'");
    expect(numKeys).toBe(2);
    expect(pair).toMatch(/^login:gate:[0-9a-f]{64}$/);
    expect(phone).toMatch(/^login:fail:[0-9a-f]{64}$/);
    expect(argv).toEqual([30_000, 1_000, 15_000, 1_000]);
  });
});
