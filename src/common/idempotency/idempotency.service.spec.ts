import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  IdempotencyService,
  hashIdempotencyPayload,
  stableJsonStringify,
} from './idempotency.service';

describe('IdempotencyService', () => {
  function createMockRedis() {
    const store = new Map<string, string>();
    return {
      store,
      set: jest.fn(async (key: string, val: string, ...args: unknown[]) => {
        const isNx = args.includes('NX');
        if (isNx && store.has(key)) return null;
        store.set(key, val);
        return 'OK';
      }),
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      del: jest.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    };
  }

  it('produces identical payload hashes regardless of object key order', () => {
    expect(stableJsonStringify({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(hashIdempotencyPayload({ b: 2, a: { y: 1, x: 2 } })).toBe(
      hashIdempotencyPayload({ a: { x: 2, y: 1 }, b: 2 }),
    );
  });

  it('executes directly when Idempotency-Key header is omitted', async () => {
    const redis = createMockRedis();
    const service = new IdempotencyService(redis as never);
    const fn = jest.fn(async () => ({ id: 1 }));

    await expect(
      service.execute({ scope: 'orders:create', actorId: 10, payload: { x: 1 } }, fn),
    ).resolves.toEqual({ id: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('rejects malformed Idempotency-Key values with 400', async () => {
    const service = new IdempotencyService(null);
    await expect(
      service.execute(
        { scope: 'orders:create', actorId: 10, key: 'short', payload: {} },
        async () => ({}),
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.execute(
        { scope: 'orders:create', actorId: 10, key: 'bad key with spaces!!', payload: {} },
        async () => ({}),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('replays cached response on duplicate request with same payload (Redis A)', async () => {
    const redis = createMockRedis();
    const service = new IdempotencyService(redis as never);
    const fn = jest.fn(async () => ({ id: 501, order_number: 'MM-501' }));

    const first = await service.execute(
      {
        scope: 'orders:create',
        actorId: 42,
        key: 'order-retry-uuid-0001',
        payload: { items: [{ variant_id: 1, quantity: 2 }], payment_method: 'COD' },
      },
      fn,
    );

    const second = await service.execute(
      {
        scope: 'orders:create',
        actorId: 42,
        key: 'order-retry-uuid-0001',
        payload: { payment_method: 'COD', items: [{ quantity: 2, variant_id: 1 }] },
      },
      fn,
    );

    expect(first).toEqual({ id: 501, order_number: 'MM-501' });
    expect(second).toEqual(first);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('throws 409 Conflict when same Idempotency-Key is reused with a different payload', async () => {
    const redis = createMockRedis();
    const service = new IdempotencyService(redis as never);

    await service.execute(
      {
        scope: 'orders:create',
        actorId: 42,
        key: 'order-retry-uuid-0002',
        payload: { items: [{ variant_id: 1, quantity: 1 }] },
      },
      async () => ({ id: 502 }),
    );

    await expect(
      service.execute(
        {
          scope: 'orders:create',
          actorId: 42,
          key: 'order-retry-uuid-0002',
          payload: { items: [{ variant_id: 1, quantity: 99 }] },
        },
        async () => ({ id: 503 }),
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('throws 409 Conflict for concurrent in-flight duplicate requests', async () => {
    const redis = createMockRedis();
    const service = new IdempotencyService(redis as never);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const p1 = service.execute(
      { scope: 'orders:create', actorId: 42, key: 'concurrent-key-0001', payload: { total: 100 } },
      async () => {
        await gate;
        return { id: 600 };
      },
    );

    // Wait a microtask so p1 acquires PROCESSING lock
    await Promise.resolve();

    await expect(
      service.execute(
        { scope: 'orders:create', actorId: 42, key: 'concurrent-key-0001', payload: { total: 100 } },
        async () => ({ id: 601 }),
      ),
    ).rejects.toThrow(ConflictException);

    release();
    await expect(p1).resolves.toEqual({ id: 600 });
  });

  it('releases PROCESSING lock when handler throws so caller can retry cleanly', async () => {
    const redis = createMockRedis();
    const service = new IdempotencyService(redis as never);
    let attempt = 0;

    await expect(
      service.execute(
        { scope: 'orders:create', actorId: 42, key: 'fail-then-retry-01', payload: { a: 1 } },
        async () => {
          attempt++;
          throw new Error('Out of stock');
        },
      ),
    ).rejects.toThrow('Out of stock');

    await expect(
      service.execute(
        { scope: 'orders:create', actorId: 42, key: 'fail-then-retry-01', payload: { a: 1 } },
        async () => {
          attempt++;
          return { id: 700 };
        },
      ),
    ).resolves.toEqual({ id: 700 });

    expect(attempt).toBe(2);
  });

  it('isolates keys per user and works via in-memory fallback when Redis is disabled', async () => {
    const service = new IdempotencyService(null);
    const fn = jest.fn(async (id: number) => ({ orderId: id }));

    const u1 = await service.execute(
      { scope: 'orders:create', actorId: 1, key: 'shared-client-key-1234', payload: { x: 1 } },
      () => fn(101),
    );
    const u1Replay = await service.execute(
      { scope: 'orders:create', actorId: 1, key: 'shared-client-key-1234', payload: { x: 1 } },
      () => fn(999),
    );
    const u2 = await service.execute(
      { scope: 'orders:create', actorId: 2, key: 'shared-client-key-1234', payload: { x: 1 } },
      () => fn(202),
    );

    expect(u1).toEqual({ orderId: 101 });
    expect(u1Replay).toEqual({ orderId: 101 });
    expect(u2).toEqual({ orderId: 202 });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
