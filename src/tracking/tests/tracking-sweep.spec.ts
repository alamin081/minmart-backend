/**
 * ============================================================
 * B7 — tracking gateway: periodic session sweep (07 §10.7)
 * ============================================================
 *
 * A silent socket is never asked to re-validate, so the gateway
 * re-checks every connected socket on a timer. These tests drive the
 * sweep directly and through the real timer (fake clock): expired
 * access token, blacklisted jti, ended session → disconnected; live
 * sockets untouched; ONE session query for all sockets; a database
 * error disconnects nobody for session reasons.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { TrackingGateway } from '../tracking.gateway';
import { DeliveryAccessService } from '../../delivery/delivery-access.service';
import { Role } from '../../common/enums/role.enum';
import {
  DEFAULT_SWEEP_INTERVAL_MS,
  MAX_SWEEP_INTERVAL_MS,
  SWEEP_QUERY_CHUNK,
  SocketEndReason,
  parseSweepIntervalMs,
} from '../ws-sweep';
import { validateEnvironment } from '../../config/env.validation';

const NOW = Date.UTC(2026, 9, 30, 12, 0, 0);
const sid = (n: number) => `7b1c5e2a-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LIVE_EXP = Math.floor(NOW / 1000) + 600; // 10 min left
const PAST_EXP = Math.floor(NOW / 1000) - 1;

type User = { sub: number; role: Role; sid?: string; jti?: string; exp?: number };

function fakeSocket(id: string, user?: User) {
  return { id, data: { user } as Record<string, unknown>, emit: jest.fn(), disconnect: jest.fn(), join: jest.fn() };
}
type FakeSocket = ReturnType<typeof fakeSocket>;

function build(opts: { live?: (ids: string[]) => Promise<Set<string>>; blacklisted?: string[]; interval?: string } = {}) {
  const sessionsService = {
    isSessionActive: jest.fn().mockResolvedValue(true),
    findLiveSessionIds: jest.fn(opts.live ?? (async (ids: string[]) => new Set(ids))),
  };
  const blacklist = { isBlacklisted: jest.fn(async (jti: string) => (opts.blacklisted ?? []).includes(jti)) };
  const config = {
    get: jest.fn((k: string) => (k === 'JWT_SECRET' ? 'access-secret' : k === 'WS_SWEEP_INTERVAL_MS' ? opts.interval : undefined)),
  };
  const gateway = new TrackingGateway(
    {} as never,
    new DeliveryAccessService({ query: jest.fn() } as never),
    { verifyAsync: jest.fn() } as never,
    config as never,
    sessionsService as never,
    blacklist as never,
  );
  const sockets = new Map<string, FakeSocket>();
  // Nest injects the Namespace for a namespaced gateway: .sockets is a Map.
  gateway.server = { sockets } as never;
  const add = (s: FakeSocket) => (sockets.set(s.id, s), s);
  return { gateway, sessionsService, blacklist, sockets, add };
}

const ended = (s: FakeSocket, reason: SocketEndReason) => {
  expect(s.emit).toHaveBeenCalledWith('session_ended', { reason });
  expect(s.disconnect).toHaveBeenCalledWith(true);
};
const kept = (s: FakeSocket) => {
  expect(s.disconnect).not.toHaveBeenCalled();
  expect(s.emit).not.toHaveBeenCalled();
};

describe('TrackingGateway.sweepSockets', () => {
  it('keeps live sockets and disconnects expired-token, blacklisted and ended-session ones', async () => {
    const ctx = build({ blacklisted: ['revoked-jti'], live: async (ids) => new Set(ids.filter((i) => i !== sid(3))) });
    const live = ctx.add(fakeSocket('live', { sub: 1, role: Role.USER, sid: sid(1), jti: 'a', exp: LIVE_EXP }));
    const expired = ctx.add(fakeSocket('expired', { sub: 2, role: Role.USER, sid: sid(2), jti: 'b', exp: PAST_EXP }));
    const black = ctx.add(fakeSocket('black', { sub: 4, role: Role.USER, sid: sid(4), jti: 'revoked-jti', exp: LIVE_EXP }));
    const gone = ctx.add(fakeSocket('gone', { sub: 3, role: Role.USER, sid: sid(3), jti: 'c', exp: LIVE_EXP }));
    const anon = ctx.add(fakeSocket('anon'));

    const r = await ctx.gateway.sweepSockets(NOW);

    kept(live);
    ended(expired, SocketEndReason.TOKEN_EXPIRED);
    ended(black, SocketEndReason.TOKEN_REVOKED);
    ended(gone, SocketEndReason.SESSION_ENDED);
    ended(anon, SocketEndReason.UNAUTHENTICATED);
    expect(r).toEqual({ checked: 5, disconnected: 4, sessionsChecked: true });
  });

  it('access-token expiry: exactly at exp the socket is ended; one second before, it is kept', async () => {
    const ctx = build();
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: 1000 }));
    await ctx.gateway.sweepSockets(999_999);
    kept(s);
    await ctx.gateway.sweepSockets(1_000_000);
    ended(s, SocketEndReason.TOKEN_EXPIRED);
  });

  it('ONE session query for all sockets — never one per socket; shared sids asked once', async () => {
    const ctx = build();
    for (let i = 0; i < 250; i++) {
      ctx.add(fakeSocket(`s${i}`, { sub: i, role: Role.USER, sid: sid(i % 200), exp: LIVE_EXP }));
    }
    await ctx.gateway.sweepSockets(NOW);

    expect(ctx.sessionsService.findLiveSessionIds).toHaveBeenCalledTimes(1);
    expect(ctx.sessionsService.findLiveSessionIds.mock.calls[0][0]).toHaveLength(200);
    expect(ctx.sessionsService.isSessionActive).not.toHaveBeenCalled();
  });

  it(`more than ${SWEEP_QUERY_CHUNK} sessions: one query per ${SWEEP_QUERY_CHUNK}, not per socket`, async () => {
    const ctx = build();
    for (let i = 0; i < SWEEP_QUERY_CHUNK + 1; i++) {
      ctx.add(fakeSocket(`s${i}`, { sub: i, role: Role.USER, sid: sid(i), exp: LIVE_EXP }));
    }
    await ctx.gateway.sweepSockets(NOW);
    expect(ctx.sessionsService.findLiveSessionIds).toHaveBeenCalledTimes(2);
  });

  it('database error: nobody is disconnected for session reasons; token expiry still applies', async () => {
    const ctx = build({ live: async () => Promise.reject(new Error('connection terminated')) });
    const a = ctx.add(fakeSocket('a', { sub: 1, role: Role.USER, sid: sid(1), exp: LIVE_EXP }));
    const b = ctx.add(fakeSocket('b', { sub: 2, role: Role.USER, sid: sid(2), exp: LIVE_EXP }));
    const old = ctx.add(fakeSocket('old', { sub: 3, role: Role.USER, sid: sid(3), exp: PAST_EXP }));

    const r = await ctx.gateway.sweepSockets(NOW);

    kept(a);
    kept(b);
    ended(old, SocketEndReason.TOKEN_EXPIRED);
    expect(r).toEqual({ checked: 3, disconnected: 1, sessionsChecked: false });
  });

  it('a blacklist lookup that throws is fail-open for that socket; its session is still checked', async () => {
    const ctx = build({ live: async () => new Set() });
    ctx.blacklist.isBlacklisted.mockRejectedValueOnce(new Error('redis down'));
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), jti: 'x', exp: LIVE_EXP }));

    await ctx.gateway.sweepSockets(NOW);
    ended(s, SocketEndReason.SESSION_ENDED);
  });

  it('legacy token without sid: no session query; ended only by expiry or blacklist', async () => {
    const ctx = build();
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, jti: 'j', exp: LIVE_EXP }));
    await ctx.gateway.sweepSockets(NOW);
    kept(s);
    expect(ctx.sessionsService.findLiveSessionIds).not.toHaveBeenCalled();
  });

  it('no sockets: no query at all', async () => {
    const ctx = build();
    expect(await ctx.gateway.sweepSockets(NOW)).toEqual({ checked: 0, disconnected: 0, sessionsChecked: true });
    expect(ctx.sessionsService.findLiveSessionIds).not.toHaveBeenCalled();
  });

  it('a sweep still running is not started twice', async () => {
    let release!: () => void;
    const ctx = build({ live: (ids) => new Promise((r) => (release = () => r(new Set(ids)))) });
    ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: LIVE_EXP }));

    const first = ctx.gateway.sweepSockets(NOW);
    await Promise.resolve();
    expect(await ctx.gateway.sweepSockets(NOW)).toMatchObject({ skipped: true });
    release();
    await first;
    expect(ctx.sessionsService.findLiveSessionIds).toHaveBeenCalledTimes(1);
  });

  it('works when the server exposes sockets one level down (root Server shape)', async () => {
    const ctx = build();
    const s = fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: PAST_EXP });
    ctx.gateway.server = { sockets: { sockets: new Map([['s', s]]) } } as never;
    await ctx.gateway.sweepSockets(NOW);
    ended(s, SocketEndReason.TOKEN_EXPIRED);
  });

  it('the reason sent to the client is a fixed code — no ids, tokens or internals', async () => {
    const ctx = build({ live: async () => new Set() });
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), jti: 'secret-jti', exp: LIVE_EXP }));
    await ctx.gateway.sweepSockets(NOW);
    expect(JSON.stringify(s.emit.mock.calls)).toBe(JSON.stringify([['session_ended', { reason: 'SESSION_ENDED' }]]));
  });
});

describe('TrackingGateway sweep timer', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('logout mid-stream: the silent socket is gone within one 30 s interval (< 60 s, 07 §10.7)', async () => {
    let revoked = false;
    const ctx = build({ live: async (ids) => (revoked ? new Set() : new Set(ids)) });
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: Math.floor(NOW / 1000) + 3600 }));
    ctx.gateway.onModuleInit();

    await jest.advanceTimersByTimeAsync(DEFAULT_SWEEP_INTERVAL_MS);
    kept(s);

    revoked = true; // the user logs out; the socket says nothing
    await jest.advanceTimersByTimeAsync(DEFAULT_SWEEP_INTERVAL_MS);
    ended(s, SocketEndReason.SESSION_ENDED);
    ctx.gateway.onModuleDestroy();
  });

  it('access token expires while connected → ended at the first sweep after exp', async () => {
    const ctx = build();
    const s = ctx.add(fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: Math.floor(NOW / 1000) + 45 }));
    ctx.gateway.onModuleInit();
    await jest.advanceTimersByTimeAsync(30_000);
    kept(s);
    await jest.advanceTimersByTimeAsync(30_000);
    ended(s, SocketEndReason.TOKEN_EXPIRED);
    ctx.gateway.onModuleDestroy();
  });

  it('WS_SWEEP_INTERVAL_MS is honoured', async () => {
    const ctx = build({ interval: '10000' });
    ctx.gateway.onModuleInit();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(ctx.sessionsService.findLiveSessionIds).toHaveBeenCalledTimes(0); // no sockets → no query
    const spy = jest.spyOn(ctx.gateway, 'sweepSockets');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(spy).toHaveBeenCalledTimes(3);
    ctx.gateway.onModuleDestroy();
  });

  it('clean shutdown: no sweep runs after onModuleDestroy', async () => {
    const ctx = build();
    ctx.gateway.onModuleInit();
    ctx.gateway.onModuleDestroy();
    const spy = jest.spyOn(ctx.gateway, 'sweepSockets');
    await jest.advanceTimersByTimeAsync(5 * DEFAULT_SWEEP_INTERVAL_MS);
    expect(spy).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a sweep that throws is logged and the timer keeps running', async () => {
    const ctx = build();
    const spy = jest.spyOn(ctx.gateway, 'sweepSockets').mockRejectedValueOnce(new Error('boom'));
    ctx.gateway.onModuleInit();
    await jest.advanceTimersByTimeAsync(2 * DEFAULT_SWEEP_INTERVAL_MS);
    expect(spy).toHaveBeenCalledTimes(2);
    ctx.gateway.onModuleDestroy();
  });
});

describe('message path: access-token expiry is enforced on every message too', () => {
  it('track_order with an expired token is refused and the socket disconnected', async () => {
    const ctx = build();
    const s = fakeSocket('s', { sub: 1, role: Role.USER, sid: sid(1), exp: Math.floor(Date.now() / 1000) - 1 });
    const reply = await ctx.gateway.handleTrackOrder(s as never, { orderId: 1 } as never);
    expect(reply).toEqual({ event: 'error', data: { message: 'Session is no longer valid' } });
    expect(s.disconnect).toHaveBeenCalled();
    expect(s.join).not.toHaveBeenCalled();
  });
});

describe('WS_SWEEP_INTERVAL_MS', () => {
  it('defaults to 30 s and accepts 5–50 s', () => {
    expect(parseSweepIntervalMs(undefined)).toBe(30_000);
    expect(parseSweepIntervalMs('')).toBe(30_000);
    expect(parseSweepIntervalMs('5000')).toBe(5_000);
    expect(parseSweepIntervalMs(String(MAX_SWEEP_INTERVAL_MS))).toBe(50_000);
  });

  it.each(['4999', '50001', '60000', '30s', '-1', '1e4', 'abc'])('refuses %p', (v) => {
    expect(() => parseSweepIntervalMs(v)).toThrow(/WS_SWEEP_INTERVAL_MS/);
  });

  it('a bad value stops the application at start-up (env validation)', () => {
    const base = { DB_HOST: 'h', DB_PORT: '5433', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd' };
    expect(() => validateEnvironment({ ...base, WS_SWEEP_INTERVAL_MS: '120000' })).toThrow(/WS_SWEEP_INTERVAL_MS/);
  });
});
