/**
 * TokenBlacklistService (B1.5) — Redis when it answers, memory always.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { TokenBlacklistService } from '../token-blacklist.service';
import { FakeRedis, memoryCache } from '../../common/tests/redis-auth-fakes';

function instance(redis: FakeRedis) {
  const cache = memoryCache();
  return { svc: new TokenBlacklistService(cache as never, redis.asService()), cache };
}

describe('TokenBlacklistService — Redis available', () => {
  it('writes the jti to Redis (shared) and to this instance', async () => {
    const redis = new FakeRedis();
    const { svc, cache } = instance(redis);

    await expect(svc.blacklistToken('jti-1', 600)).resolves.toEqual({ shared: true });

    expect(redis.store.has('bl:jti-1')).toBe(true);
    expect(cache.map.has('bl:jti-1')).toBe(true);
    await expect(svc.isBlacklisted('jti-1')).resolves.toBe(true);
  });

  it('a jti blacklisted by ANOTHER instance is seen through Redis', async () => {
    const redis = new FakeRedis();
    const a = instance(redis);
    const b = instance(redis);

    await a.svc.blacklistToken('jti-2', 600);

    expect(b.cache.map.has('bl:jti-2')).toBe(false); // nothing local on B
    await expect(b.svc.isBlacklisted('jti-2')).resolves.toBe(true);
  });

  it('an unknown jti is not blacklisted', async () => {
    await expect(instance(new FakeRedis()).svc.isBlacklisted('never')).resolves.toBe(false);
  });
});

describe('TokenBlacklistService — Redis unavailable', () => {
  it('falls back to this instance\'s memory and says the write was NOT shared', async () => {
    const redis = new FakeRedis();
    redis.mode = 'down';
    const { svc, cache } = instance(redis);

    await expect(svc.blacklistToken('jti-3', 600)).resolves.toEqual({ shared: false });

    expect(cache.map.has('bl:jti-3')).toBe(true);
    expect(redis.store.has('bl:jti-3')).toBe(false);
    await expect(svc.isBlacklisted('jti-3')).resolves.toBe(true); // this instance still rejects it
  });

  it('memory is NOT shared: another instance does not see an outage-time blacklist', async () => {
    const redis = new FakeRedis();
    redis.mode = 'down';
    const a = instance(redis);
    const b = instance(redis);

    await a.svc.blacklistToken('jti-4', 600);

    // Documented limitation — the PostgreSQL session is what protects
    // sid-bearing tokens on instance B (see jwt-auth-guard-redis.spec).
    await expect(b.svc.isBlacklisted('jti-4')).resolves.toBe(false);
  });

  it('a read during an outage answers from memory instead of failing', async () => {
    const redis = new FakeRedis();
    const { svc } = instance(redis);
    await svc.blacklistToken('jti-5', 600);
    redis.mode = 'down';

    await expect(svc.isBlacklisted('jti-5')).resolves.toBe(true);
    await expect(svc.isBlacklisted('other')).resolves.toBe(false);
  });
});

describe('TokenBlacklistService — Redis out of memory (noeviction)', () => {
  it('a refused write falls back to memory and is reported as not shared', async () => {
    const redis = new FakeRedis();
    redis.mode = 'oom';
    const { svc, cache } = instance(redis);
    const warn = jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn');

    await expect(svc.blacklistToken('jti-6', 600)).resolves.toEqual({ shared: false });

    expect(cache.map.has('bl:jti-6')).toBe(true);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('jti-6'); // no identifier in logs
  });

  it('keys already in Redis remain and are still enforced while it is full', async () => {
    const redis = new FakeRedis();
    const a = instance(redis);
    const b = instance(redis);
    await a.svc.blacklistToken('old-jti', 600);

    redis.mode = 'oom';
    await a.svc.blacklistToken('new-jti', 600);

    expect(redis.store.has('bl:old-jti')).toBe(true);
    await expect(b.svc.isBlacklisted('old-jti')).resolves.toBe(true);
  });
});

describe('TokenBlacklistService — Redis restart', () => {
  it('resumes shared writes after Redis returns; outage-time entries are not back-filled', async () => {
    const redis = new FakeRedis();
    const { svc } = instance(redis);

    redis.mode = 'down';
    await svc.blacklistToken('during-outage', 600);
    redis.mode = 'up';
    await expect(svc.blacklistToken('after-restart', 600)).resolves.toEqual({ shared: true });

    expect(redis.store.has('bl:after-restart')).toBe(true);
    // Not synchronised from memory — by design; this instance still has it locally.
    expect(redis.store.has('bl:during-outage')).toBe(false);
    await expect(svc.isBlacklisted('during-outage')).resolves.toBe(true);
  });
});
