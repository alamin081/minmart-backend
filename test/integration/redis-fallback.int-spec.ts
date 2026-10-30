/**
 * ============================================================
 * B1.5 — the real ioredis client: outage, OOM, restart
 * ============================================================
 *
 * Run:  npm run test:integration
 *
 * Exercises the production client exactly as RedisModule builds it
 * (createRedisClient: offline queue off, 500 ms timeouts, retryStrategy,
 * 'error' listener, mm: prefix, AUTH) against a minimal in-process
 * server that speaks the Redis wire protocol (RESP) on a local TCP port.
 * No Docker container is started.
 *
 * What this proves: how OUR side behaves when Redis answers, refuses
 * writes with OOM, disappears, and comes back.
 *
 * What it does NOT prove — real Redis server behaviour: AOF durability
 * across a restart and noeviction keeping keys under memory pressure.
 * Those need the real redis:7.4.12-alpine container and are listed in
 * the B1.5 report as pending.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import * as net from 'net';
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { createRedisClient } from '../../src/redis/redis.client';
import { RedisService } from '../../src/redis/redis.service';
import { TokenBlacklistService } from '../../src/sessions/token-blacklist.service';
import { memoryCache } from '../../src/common/tests/redis-auth-fakes';
import { LoginAttemptsService } from '../../src/authentication/login-attempts.service';

const PASSWORD = 'test-only-password';

// ─── A minimal RESP server ───────────────────────────────────

class RespServer {
  readonly store = new Map<string, string>();
  oom = false;
  evalCalls = 0;
  port = 0;
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();

  async start(port = 0): Promise<number> {
    this.server = net.createServer((socket) => this.serve(socket));
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this.port;
  }

  /** Kill every connection and stop listening — what a crashed Redis looks like. */
  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  private serve(socket: net.Socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    let authed = false;
    let buf = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const parsed = parseCommand(buf);
        if (!parsed) break;
        buf = buf.subarray(parsed.consumed);
        const [cmd, ...args] = parsed.args;
        const name = cmd.toUpperCase();

        if (name === 'AUTH') {
          authed = args[args.length - 1] === PASSWORD;
          socket.write(authed ? '+OK\r\n' : '-WRONGPASS invalid username-password pair\r\n');
          continue;
        }
        if (!authed) {
          socket.write('-NOAUTH Authentication required.\r\n');
          continue;
        }
        socket.write(this.reply(name, args));
      }
    });
  }

  private reply(name: string, args: string[]): string {
    switch (name) {
      case 'INFO':
        return bulk('# Server\r\nredis_version:7.4.12\r\nloading:0\r\n');
      case 'PING':
        return '+PONG\r\n';
      case 'SET':
        // noeviction: refuse the write, keep everything already stored.
        if (this.oom) return "-OOM command not allowed when used memory > 'maxmemory'.\r\n";
        this.store.set(args[0], args[1]);
        return '+OK\r\n';
      case 'EXISTS':
        return `:${args.filter((k) => this.store.has(k)).length}\r\n`;
      case 'EVAL':
        // B7 login-attempt scripts write; under noeviction a full Redis
        // refuses them. Not implemented otherwise (an error reply too).
        this.evalCalls++;
        if (this.oom) return "-OOM command not allowed when used memory > 'maxmemory'.\r\n";
        return "-ERR unknown command 'EVAL'\r\n";
      case 'QUIT':
        return '+OK\r\n';
      default:
        return `-ERR unknown command '${name}'\r\n`;
    }
  }
}

const bulk = (s: string) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;

/** Parse one `*N\r\n$len\r\narg\r\n…` command; null if incomplete. */
function parseCommand(buf: Buffer): { args: string[]; consumed: number } | null {
  if (buf.length === 0 || buf[0] !== 0x2a) return null; // '*'
  let pos = 0;
  const line = () => {
    const end = buf.indexOf('\r\n', pos);
    if (end === -1) return null;
    const s = buf.subarray(pos, end).toString();
    pos = end + 2;
    return s;
  };
  const head = line();
  if (head === null) return null;
  const n = Number(head.slice(1));
  const args: string[] = [];
  for (let i = 0; i < n; i++) {
    const len = line();
    if (len === null) return null;
    const size = Number(len.slice(1));
    if (buf.length < pos + size + 2) return null;
    args.push(buf.subarray(pos, pos + size).toString());
    pos += size + 2;
  }
  return { args, consumed: pos };
}

// ─── Helpers ─────────────────────────────────────────────────

const silent = Object.assign(new Logger('Redis'), { log: () => undefined, warn: () => undefined });

function config(port: number, password = PASSWORD) {
  const values: Record<string, string | number> = {
    REDIS_ENABLED: 'true',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: port,
    REDIS_PASSWORD: password,
  };
  return { get: (k: string) => values[k] } as never;
}

async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** A port nothing is listening on (bound briefly, then released). */
async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const clients: Redis[] = [];
function connect(port: number, password?: string) {
  const client = createRedisClient(config(port, password), silent)!;
  clients.push(client);
  const redis = new RedisService(client);
  const blacklist = new TokenBlacklistService(memoryCache() as never, redis);
  return { client, redis, blacklist };
}

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
});

// ═══════════════════════════════════════════════════════════════

describe('real ioredis client — Redis available', () => {
  const server = new RespServer();
  beforeAll(() => server.start());
  afterAll(() => server.stop());

  it('authenticates and writes the blacklist under the mm: prefix', async () => {
    const a = connect(server.port);
    await until(() => a.client.status === 'ready');

    await expect(a.blacklist.blacklistToken('jti-int-1', 600)).resolves.toEqual({ shared: true });

    expect(server.store.has('mm:bl:jti-int-1')).toBe(true);
    expect([...server.store.keys()].every((k) => k.startsWith('mm:'))).toBe(true);
  });

  it('another instance (its own client and memory) sees it through Redis', async () => {
    const a = connect(server.port);
    const b = connect(server.port);
    await until(() => a.client.status === 'ready' && b.client.status === 'ready');

    await a.blacklist.blacklistToken('jti-int-2', 600);

    await expect(b.blacklist.isBlacklisted('jti-int-2')).resolves.toBe(true);
  });

  it('health ping answers', async () => {
    const a = connect(server.port);
    await until(() => a.client.status === 'ready');
    await expect(a.redis.ping()).resolves.toBe(true);
  });

  it('a wrong password never becomes ready, and everything falls back without throwing', async () => {
    const bad = connect(server.port, 'wrong');
    await new Promise((r) => setTimeout(r, 500));

    expect(bad.client.status).not.toBe('ready');
    await expect(bad.blacklist.blacklistToken('jti-int-3', 600)).resolves.toEqual({ shared: false });
    await expect(bad.blacklist.isBlacklisted('jti-int-3')).resolves.toBe(true); // local memory
    expect(server.store.has('mm:bl:jti-int-3')).toBe(false);
  });
});

describe('real ioredis client — Redis out of memory (OOM reply)', () => {
  const server = new RespServer();
  beforeAll(() => server.start());
  afterAll(() => server.stop());

  it('a refused write is reported as not shared and kept in memory; earlier keys still answer', async () => {
    const a = connect(server.port);
    const b = connect(server.port);
    await until(() => a.client.status === 'ready' && b.client.status === 'ready');
    await a.blacklist.blacklistToken('before-oom', 600);

    server.oom = true;
    await expect(a.blacklist.blacklistToken('during-oom', 600)).resolves.toEqual({ shared: false });

    await expect(a.blacklist.isBlacklisted('during-oom')).resolves.toBe(true); // this instance
    await expect(b.blacklist.isBlacklisted('before-oom')).resolves.toBe(true); // still shared
    expect(server.store.has('mm:bl:before-oom')).toBe(true);
    expect(a.client.status).toBe('ready'); // OOM is a reply, not a disconnect
    server.oom = false;
  });
});

describe('real ioredis client — outage and restart', () => {
  it('fails fast while Redis is down, then reconnects and resumes when it returns', async () => {
    const server = new RespServer();
    const port = await server.start();
    const a = connect(port);
    await until(() => a.client.status === 'ready');

    await server.stop(); // Redis crashes
    await until(() => a.client.status !== 'ready');

    // No waiting on the reconnect: the offline queue is off.
    const t0 = Date.now();
    await expect(a.blacklist.blacklistToken('during-outage', 600)).resolves.toEqual({ shared: false });
    await expect(a.blacklist.isBlacklisted('unknown')).resolves.toBe(false);
    expect(Date.now() - t0).toBeLessThan(600);
    await expect(a.blacklist.isBlacklisted('during-outage')).resolves.toBe(true); // memory fallback
    await expect(a.redis.ping()).resolves.toBe(false);

    await server.start(port); // Redis restarts on the same port
    await until(() => a.client.status === 'ready');

    await expect(a.blacklist.blacklistToken('after-restart', 600)).resolves.toEqual({ shared: true });
    expect(server.store.has('mm:bl:after-restart')).toBe(true);
    // Outage-time entries are not back-filled into Redis — by design.
    expect(server.store.has('mm:bl:during-outage')).toBe(false);

    await server.stop();
  });

  it('starting with Redis absent does not throw or crash, and connects once Redis appears', async () => {
    const port = await freePort();
    const a = connect(port); // nothing listening yet
    await new Promise((r) => setTimeout(r, 300));

    expect(a.client.status).not.toBe('ready');
    await expect(a.blacklist.blacklistToken('early', 600)).resolves.toEqual({ shared: false });

    const server = new RespServer();
    await server.start(port);
    await until(() => a.client.status === 'ready');
    await expect(a.blacklist.blacklistToken('late', 600)).resolves.toEqual({ shared: true });

    await server.stop();
  });
});

describe('REDIS_ENABLED not true', () => {
  it('builds no client at all; everything runs in memory', async () => {
    const client = createRedisClient({ get: () => undefined } as never, silent);
    expect(client).toBeNull();

    const blacklist = new TokenBlacklistService(memoryCache() as never, new RedisService(null));
    await expect(blacklist.blacklistToken('j', 60)).resolves.toEqual({ shared: false });
    await expect(blacklist.isBlacklisted('j')).resolves.toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// B7 — login-attempt storage on the real client (07 §9.7, §11.2–11.6)
// ═══════════════════════════════════════════════════════════════

class RecordingAttempts extends LoginAttemptsService {
  readonly slept: number[] = [];
  protected sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    return Promise.resolve();
  }
}
const attemptsConfig = { get: (k: string) => (k === 'JWT_SECRET' ? 'test-only-jwt' : undefined) } as never;
async function failOnce(svc: LoginAttemptsService, ip = '203.0.113.5') {
  const a = await svc.begin('01990000920', ip);
  await a.fail();
  await a.release();
}

describe('B7 login attempts — Redis refusing writes (OOM under noeviction)', () => {
  const server = new RespServer();
  beforeAll(() => server.start());
  afterAll(() => server.stop());

  it('the script is refused, the attempt is counted in memory, the client stays ready, delays stay progressive', async () => {
    const { client } = connect(server.port);
    await until(() => client.status === 'ready');
    server.oom = true;
    const before = server.evalCalls;
    const svc = new RecordingAttempts(client, attemptsConfig);

    await failOnce(svc);
    await failOnce(svc);
    const ok = await svc.begin('01990000920', '198.51.100.7');
    await ok.succeed();
    await ok.release();

    expect(server.evalCalls).toBeGreaterThan(before); // Redis was tried
    expect(svc.slept).toEqual([1_000, 2_000]);         // memory kept the policy
    expect(client.status).toBe('ready');                // OOM is a reply, not a disconnect
    expect([...server.store.keys()].some((k) => k.includes('login'))).toBe(false); // nothing half-written
    server.oom = false;
  });
});

describe('B7 login attempts — outage and recovery', () => {
  it('fails fast to memory while Redis is down (no hang beyond the 500 ms timeout), and tries Redis again once it is back', async () => {
    const server = new RespServer();
    const port = await server.start();
    const { client } = connect(port);
    await until(() => client.status === 'ready');
    const svc = new RecordingAttempts(client, attemptsConfig);

    await server.stop();
    await until(() => client.status !== 'ready');
    const t0 = Date.now();
    await failOnce(svc);
    expect(Date.now() - t0).toBeLessThan(1_000); // memory, not waiting on Redis
    expect(svc.slept).toEqual([1_000]);

    const back = new RespServer();
    await back.start(port);
    await until(() => client.status === 'ready');
    await failOnce(svc, '203.0.113.6');
    expect(back.evalCalls).toBeGreaterThan(0); // Redis is used again without a restart
    await back.stop();
  });
});

describe('B7 login attempts — REDIS_ENABLED not true', () => {
  it('no client: memory only, same policy', async () => {
    const svc = new RecordingAttempts(null, attemptsConfig);
    await failOnce(svc);
    await failOnce(svc);
    await failOnce(svc);
    expect(svc.slept).toEqual([1_000, 2_000, 4_000]);
  });
});
