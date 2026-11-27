/**
 * RedisService never throws and never claims a write it did not get.
 * The client is a double here; the real ioredis client is exercised in
 * test/integration/redis-fallback.int-spec.ts.
 */

import { RedisService } from '../redis.service';

function client(over: Record<string, jest.Mock> = {}) {
  return {
    set: jest.fn().mockResolvedValue('OK'),
    exists: jest.fn().mockResolvedValue(1),
    ping: jest.fn().mockResolvedValue('PONG'),
    quit: jest.fn().mockResolvedValue('OK'),
    disconnect: jest.fn(),
    ...over,
  };
}

/** What ioredis rejects with when Redis refuses a write under noeviction. */
const oom = Object.assign(
  new Error("OOM command not allowed when used memory > 'maxmemory'."),
  { name: 'ReplyError' },
);
const down = Object.assign(new Error("Stream isn't writeable and enableOfflineQueue options is false"), {
  name: 'Error',
});
const timeout = Object.assign(new Error('Command timed out'), { name: 'Error' });

describe('RedisService — disabled (REDIS_ENABLED not true)', () => {
  const svc = new RedisService(null);

  it('reports disabled and never touches anything', async () => {
    expect(svc.enabled).toBe(false);
    await expect(svc.setWithTtl('k', 'v', 10)).resolves.toBe(false);
    await expect(svc.exists('k')).resolves.toBeNull();
    await expect(svc.ping()).resolves.toBe(false);
  });
});

describe('RedisService — enabled', () => {
  it('SET with an EX ttl, and true only for OK', async () => {
    const c = client();
    const svc = new RedisService(c as never);

    await expect(svc.setWithTtl('bl:j', '1', 120)).resolves.toBe(true);
    expect(c.set).toHaveBeenCalledWith('bl:j', '1', 'EX', 120);
  });

  it('rounds a fractional ttl up and never sends 0 (which Redis rejects)', async () => {
    const c = client();
    const svc = new RedisService(c as never);

    await svc.setWithTtl('k', '1', 0.2);
    expect(c.set).toHaveBeenCalledWith('k', '1', 'EX', 1);
  });

  it.each([
    ['OOM under noeviction', oom],
    ['disconnected (offline queue off)', down],
    ['a command timeout', timeout],
  ])('a refused write (%s) is false, not an exception', async (_l, err) => {
    const svc = new RedisService(client({ set: jest.fn().mockRejectedValue(err) }) as never);
    await expect(svc.setWithTtl('k', '1', 10)).resolves.toBe(false);
  });

  it('a non-OK reply is not reported as success', async () => {
    const svc = new RedisService(client({ set: jest.fn().mockResolvedValue(null) }) as never);
    await expect(svc.setWithTtl('k', '1', 10)).resolves.toBe(false);
  });

  it('EXISTS answers true/false, and null when Redis cannot answer', async () => {
    await expect(new RedisService(client() as never).exists('k')).resolves.toBe(true);
    await expect(
      new RedisService(client({ exists: jest.fn().mockResolvedValue(0) }) as never).exists('k'),
    ).resolves.toBe(false);
    await expect(
      new RedisService(client({ exists: jest.fn().mockRejectedValue(down) }) as never).exists('k'),
    ).resolves.toBeNull();
  });

  it('never logs the key or the value', async () => {
    const svc = new RedisService(client({ set: jest.fn().mockRejectedValue(oom) }) as never);
    const warn = jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn');

    await svc.setWithTtl('bl:secret-jti-123', 'v', 10);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-jti-123');
  });

  it('closes the connection on shutdown, and disconnects if quit fails', async () => {
    const c = client({ quit: jest.fn().mockRejectedValue(down) });
    await new RedisService(c as never).onModuleDestroy();
    expect(c.disconnect).toHaveBeenCalled();
  });

  it('ping() fast-fails when client status is not ready and times out boundedly on hang', async () => {
    const disconnected = { ...client(), status: 'reconnecting' };
    const svcDisconnected = new RedisService(disconnected as never);
    await expect(svcDisconnected.ping()).resolves.toBe(false);
    expect(disconnected.ping).not.toHaveBeenCalled();

    const hanging = { ...client({ ping: jest.fn(() => new Promise(() => undefined)) }), status: 'ready' };
    const svcHanging = new RedisService(hanging as never);
    const start = Date.now();
    await expect(svcHanging.ping()).resolves.toBe(false);
    expect(Date.now() - start).toBeLessThan(1_000);
  });
});
