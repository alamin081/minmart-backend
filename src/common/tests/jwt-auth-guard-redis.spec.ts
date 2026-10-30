/**
 * ============================================================
 * B1.5 — JwtAuthGuard with Redis up, down, full, and across instances
 * ============================================================
 *
 * The real JwtAuthGuard and the real TokenBlacklistService. Doubles:
 * the JWT signature check, the shared "Redis" (FakeRedis) and
 * SessionsService.isSessionActive — the PostgreSQL session check.
 *
 * The rule under test: the Redis blacklist and the PostgreSQL session
 * check are BOTH enforced; Redis being unavailable falls back to
 * memory and never skips the session check; a session check that
 * cannot be completed fails closed.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { TokenBlacklistService } from '../../sessions/token-blacklist.service';
import { FakeRedis, memoryCache } from './redis-auth-fakes';
import { Role } from '../enums/role.enum';

const SID = '7b1c5e2a-0000-4000-8000-000000000001';

/** sid → live? — the PostgreSQL session table, shared by every instance. */
class FakeSessions {
  readonly live = new Map<string, boolean>();
  failing = false;
  readonly isSessionActive = jest.fn(async (sid: string) => {
    if (this.failing) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
    return this.live.get(sid) ?? false;
  });
}

/** One simulated backend instance: its own memory, the shared Redis and DB. */
function backend(redis: FakeRedis, sessions: FakeSessions) {
  const blacklist = new TokenBlacklistService(memoryCache() as never, redis.asService());
  const jwt = { verifyAsync: jest.fn() };
  const guard = new JwtAuthGuard(
    jwt as never,
    { getAllAndOverride: () => false } as never, // not @Public
    // Key-aware: only JWT_SECRET is set; LEGACY_TOKEN_SUNSET_AT is unset (B2).
    { get: (key: string) => (key === 'JWT_SECRET' ? 'access-secret' : undefined) } as never,
    blacklist,
    sessions as never,
  );

  /** Run the guard for a request carrying `payload` as its verified token. */
  const authenticate = async (payload: Record<string, unknown>) => {
    jwt.verifyAsync.mockResolvedValue({ sub: 1, phone: '01700000001', role: Role.USER, ...payload });
    const req = { headers: { authorization: 'Bearer t' } };
    const ctx = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return guard.canActivate(ctx);
  };
  return { blacklist, authenticate };
}

function world() {
  const redis = new FakeRedis();
  const sessions = new FakeSessions();
  sessions.live.set(SID, true);
  return { redis, sessions };
}

const token = { jti: 'jti-1', sid: SID };

// ═══════════════════════════════════════════════════════════════

describe('Redis available', () => {
  it('a valid sid session passes PostgreSQL validation', async () => {
    const { redis, sessions } = world();
    await expect(backend(redis, sessions).authenticate(token)).resolves.toBe(true);
    expect(sessions.isSessionActive).toHaveBeenCalledWith(SID);
  });

  it('a blacklisted jti is rejected', async () => {
    const { redis, sessions } = world();
    const app = backend(redis, sessions);
    await app.blacklist.blacklistToken('jti-1', 600);

    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a revoked session is rejected', async () => {
    const { redis, sessions } = world();
    sessions.live.set(SID, false);

    await expect(backend(redis, sessions).authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('both are enforced: not blacklisted but revoked → rejected; blacklisted but live → rejected', async () => {
    const { redis, sessions } = world();
    const app = backend(redis, sessions);

    sessions.live.set(SID, false);
    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);

    sessions.live.set(SID, true);
    await app.blacklist.blacklistToken('jti-1', 600);
    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('Redis unavailable', () => {
  it('a valid sid session remains usable', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    await expect(backend(redis, sessions).authenticate(token)).resolves.toBe(true);
  });

  it('a revoked sid session is still rejected', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    sessions.live.set(SID, false);

    await expect(backend(redis, sessions).authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('no request skips the PostgreSQL session check because Redis is down', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    const app = backend(redis, sessions);

    await app.authenticate(token);
    await app.authenticate(token);

    expect(sessions.isSessionActive).toHaveBeenCalledTimes(2);
  });

  it('falls back to this instance\'s memory blacklist', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    const app = backend(redis, sessions);
    await app.blacklist.blacklistToken('jti-1', 600);

    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each(['up', 'down'] as const)(
    'PostgreSQL failure fails closed (Redis %s)',
    async (mode) => {
      const { redis, sessions } = world();
      redis.mode = mode;
      sessions.failing = true;

      await expect(backend(redis, sessions).authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );
});

describe('Redis out of memory', () => {
  it('a blacklist that could not reach Redis is still enforced: locally, and via the session everywhere', async () => {
    const { redis, sessions } = world();
    redis.mode = 'oom';
    const a = backend(redis, sessions);
    const b = backend(redis, sessions);

    await a.blacklist.blacklistToken('jti-1', 600);
    sessions.live.set(SID, false); // what logout does next

    await expect(a.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(b.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('Multiple backend instances', () => {
  it.each(['up', 'down', 'oom'] as const)(
    'a revoked sid session is rejected by every instance (Redis %s)',
    async (mode) => {
      const { redis, sessions } = world();
      redis.mode = mode;
      const instances = [backend(redis, sessions), backend(redis, sessions), backend(redis, sessions)];

      // Logged out via instance 0 — the others never saw it in memory.
      await instances[0].blacklist.blacklistToken('jti-1', 600);
      sessions.live.set(SID, false);

      for (const app of instances) {
        await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
      }
    },
  );
});

describe('Redis restart', () => {
  it('during and after the outage the session check never stops', async () => {
    const { redis, sessions } = world();
    const app = backend(redis, sessions);

    redis.mode = 'down';
    await expect(app.authenticate(token)).resolves.toBe(true);
    sessions.live.set(SID, false); // revoked while Redis was down
    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);

    redis.mode = 'up'; // back
    await expect(app.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sessions.isSessionActive).toHaveBeenCalledTimes(3);
  });

  it('after recovery the shared blacklist works again across instances', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    const a = backend(redis, sessions);
    const b = backend(redis, sessions);

    redis.mode = 'up';
    await a.blacklist.blacklistToken('jti-1', 600);

    await expect(b.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('Legacy tokens without sid — documented limitation until B2', () => {
  it('are accepted without any session check (existing compatibility behaviour)', async () => {
    const { redis, sessions } = world();
    await expect(backend(redis, sessions).authenticate({ jti: 'legacy-1' })).resolves.toBe(true);
    expect(sessions.isSessionActive).not.toHaveBeenCalled();
  });

  it('are revoked by the blacklist alone — on every instance only while Redis is up', async () => {
    const { redis, sessions } = world();
    const a = backend(redis, sessions);
    const b = backend(redis, sessions);
    await a.blacklist.blacklistToken('legacy-1', 600);

    await expect(b.authenticate({ jti: 'legacy-1' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('GAP: logged out during a Redis outage, a legacy token stays valid on OTHER instances', async () => {
    const { redis, sessions } = world();
    redis.mode = 'down';
    const a = backend(redis, sessions);
    const b = backend(redis, sessions);
    await a.blacklist.blacklistToken('legacy-1', 600);

    await expect(a.authenticate({ jti: 'legacy-1' })).rejects.toBeInstanceOf(UnauthorizedException);
    // Not protected — no sid, no session to check. Closed by the B2 sunset.
    await expect(b.authenticate({ jti: 'legacy-1' })).resolves.toBe(true);
  });
});
