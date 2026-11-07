/**
 * ============================================================
 * AUTH-3 — UsersService.anonymizeAccount / anonymizeUser
 * ============================================================
 *
 * The anonymisation runs in Postgres; what is under test here is what is
 * sent: the user-row patch, every statement of the transaction (with the
 * user id bound, never interpolated), the order of revocation and
 * transaction, the audit entry, and the admin route's checks. Doubled
 * repositories; nothing touches a database.
 */

import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { isMobilePhone } from 'class-validator';
import { UsersService, ACTIVE_ORDER_STATUSES, KEPT_GATEWAY_KEYS, deletedAccountPhone } from '../users.service';
import { SessionRevocationReason } from '../../sessions/session.constants';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Role } from '../../common/enums/role.enum';

const USER_ID = 7;

function build(opts: { activeOrders?: number; revokeFails?: boolean; existing?: Record<string, unknown> | null } = {}) {
  const calls: string[] = [];
  const queries: { sql: string; params: unknown[] }[] = [];
  const patches: Record<string, unknown>[] = [];
  const m = {
    update: jest.fn(async (_e: unknown, _w: unknown, patch: Record<string, unknown>) => void patches.push(patch)),
    query: jest.fn(async (sql: string, params: unknown[]) => void queries.push({ sql, params })),
  };
  const userRepo = {
    findOne: jest.fn().mockResolvedValue(
      opts.existing === undefined
        ? { id: USER_ID, phone: '01700000007', email: 'k@example.com', role: Role.USER, status: AccountStatus.ACTIVE, deleted_at: null }
        : opts.existing,
    ),
    manager: { transaction: jest.fn(async (cb: (x: typeof m) => Promise<void>) => { calls.push('tx:begin'); await cb(m); calls.push('tx:end'); }) },
  };
  const orderRepo = { count: jest.fn().mockResolvedValue(opts.activeOrders ?? 0) };
  const audit = { log: jest.fn(async () => void calls.push('audit')) };
  const sessions = {
    revokeAllUserSessions: jest.fn(async (_id: number, reason: string) => {
      calls.push(`revoke:${reason}`);
      if (opts.revokeFails) throw new Error('db down');
      return 1;
    }),
  };
  const service = new UsersService(userRepo as never, orderRepo as never, audit as never, sessions as never, {} as never);
  return { service, userRepo, orderRepo, audit, sessions, calls, queries, patches };
}

describe('deletedAccountPhone', () => {
  it('fits varchar(20) for any 32-bit id, is unique per id and is never a valid phone', () => {
    expect(deletedAccountPhone(2147483647).length).toBeLessThanOrEqual(20);
    expect(deletedAccountPhone(1)).not.toBe(deletedAccountPhone(11));
    expect(isMobilePhone(deletedAccountPhone(USER_ID), 'bn-BD')).toBe(false);
  });
});

describe('anonymizeAccount', () => {
  it('self: revoke → transaction → revoke again → audit, with USER_LOGOUT_ALL', async () => {
    const t = build();
    await t.service.anonymizeAccount(USER_ID, { by: 'self', actorId: USER_ID, ipAddress: '203.0.113.9' });
    expect(t.calls).toEqual([
      `revoke:${SessionRevocationReason.USER_LOGOUT_ALL}`, 'tx:begin', 'tx:end',
      `revoke:${SessionRevocationReason.USER_LOGOUT_ALL}`, 'audit',
    ]);
  });

  it('blanks every personal field of the user row and makes the password unusable', async () => {
    const t = build();
    await t.service.anonymizeAccount(USER_ID, { by: 'self', actorId: USER_ID });
    const patch = t.patches[0];
    expect(patch).toMatchObject({
      full_name: 'Deleted User', email: null, phone: 'deleted-7', address: null, gender: null, avatar_url: null,
      password_reset_token: null, password_reset_expires: null, must_change_password: false,
      status: AccountStatus.INACTIVE, deleted_at: expect.any(Date),
    });
    // Not a bcrypt hash ($2…), so no password can ever match it.
    expect(String(patch.password)).toMatch(/^!deleted:[0-9a-f]{64}$/);
    expect(patch).not.toHaveProperty('refresh_token');
  });

  it('deletes addresses, cart, wishlist, notifications; unlinks search logs; blanks order contact data and trims payment payloads — all with the id bound', async () => {
    const t = build();
    await t.service.anonymizeAccount(USER_ID, { by: 'self', actorId: USER_ID });
    const sql = t.queries.map((q) => q.sql.replace(/\s+/g, ' '));
    expect(sql).toEqual([
      'DELETE FROM "user_addresses" WHERE "user_id" = $1',
      'DELETE FROM "carts" WHERE "user_id" = $1',
      'DELETE FROM "wishlists" WHERE "user_id" = $1',
      'DELETE FROM "notifications" WHERE "user_id" = $1',
      'UPDATE "search_logs" SET "user_id" = NULL WHERE "user_id" = $1',
      expect.stringMatching(/^UPDATE "orders" SET "shipping_address" = \$2, "shipping_phone" = \$2, "shipping_email" = NULL, "notes" = NULL WHERE "user_id" = \$1$/),
      expect.stringMatching(/^UPDATE "payments" p SET "gateway_url" = NULL, "gateway_response" = CASE .*jsonb_each.*= ANY\(\$2::text\[\]\).* WHERE p\."order_id" = o\."id" AND o\."user_id" = \$1$/),
    ]);
    for (const q of t.queries) {
      expect(q.params[0]).toBe(USER_ID);
      expect(q.sql).not.toContain(String(USER_ID));
    }
    expect(t.queries[5].params[1]).toBe('deleted');
    expect(t.queries[6].params[1]).toBe(KEPT_GATEWAY_KEYS);
  });

  it('keeps only non-personal gateway keys', () => {
    for (const personal of ['cus_name', 'cus_email', 'cus_phone', 'cus_add1', 'card_no', 'rejected_validation']) {
      expect(KEPT_GATEWAY_KEYS).not.toContain(personal);
    }
    expect(KEPT_GATEWAY_KEYS).toEqual(expect.arrayContaining(['tran_id', 'val_id', 'bank_tran_id', 'amount', 'status']));
  });

  it('audit names actor, action and target only — never the old values', async () => {
    const t = build();
    await t.service.anonymizeAccount(USER_ID, { by: 'self', actorId: USER_ID, ipAddress: '203.0.113.9' });
    const entry = (t.audit.log.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(entry).toMatchObject({ userId: USER_ID, action: 'ACCOUNT_SELF_DELETED', entityType: 'user', entityId: USER_ID, ipAddress: '203.0.113.9' });
    expect(entry.oldValues).toBeUndefined();
  });

  it('a failed revocation aborts before any data changes (503)', async () => {
    const t = build({ revokeFails: true });
    await expect(t.service.anonymizeAccount(USER_ID, { by: 'self', actorId: USER_ID })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.userRepo.manager.transaction).not.toHaveBeenCalled();
    expect(t.audit.log).not.toHaveBeenCalled();
  });
});

describe('assertNoActiveOrders', () => {
  it('counts PENDING, CONFIRMED, PROCESSING, OUT_FOR_DELIVERY only', async () => {
    expect([...ACTIVE_ORDER_STATUSES].sort()).toEqual(
      [OrderStatus.CONFIRMED, OrderStatus.OUT_FOR_DELIVERY, OrderStatus.PENDING, OrderStatus.PROCESSING].sort(),
    );
    const t = build();
    await t.service.assertNoActiveOrders(USER_ID);
    const where = (t.orderRepo.count.mock.calls[0] as unknown[])[0] as { where: { user: { id: number }; status: { _value: unknown } } };
    expect(where.where.user.id).toBe(USER_ID);
    expect(where.where.status._value).toEqual(ACTIVE_ORDER_STATUSES);
  });

  it('any active order → 409 ACCOUNT_HAS_ACTIVE_ORDERS', async () => {
    const t = build({ activeOrders: 2 });
    const err = await t.service.assertNoActiveOrders(USER_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: 'ACCOUNT_HAS_ACTIVE_ORDERS' });
  });
});

describe('anonymizeUser (admin route, now on the shared core)', () => {
  it('looks the row up withDeleted and uses ADMIN_REVOKED + USER_ANONYMIZED', async () => {
    const t = build();
    await expect(t.service.anonymizeUser(USER_ID, 1)).resolves.toEqual({ message: 'User anonymized successfully' });
    expect(t.userRepo.findOne).toHaveBeenCalledWith({ where: { id: USER_ID }, withDeleted: true });
    expect(t.calls[0]).toBe(`revoke:${SessionRevocationReason.ADMIN_REVOKED}`);
    expect(t.audit.log).toHaveBeenCalledWith(expect.objectContaining({ userId: 1, action: 'USER_ANONYMIZED', entityId: USER_ID }));
  });

  it('404 for an unknown id; 409 when already anonymised; 409 with active orders', async () => {
    await expect(build({ existing: null }).service.anonymizeUser(USER_ID, 1)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      build({ existing: { id: USER_ID, phone: 'deleted-7', deleted_at: new Date() } }).service.anonymizeUser(USER_ID, 1),
    ).rejects.toBeInstanceOf(ConflictException);
    const busy = build({ activeOrders: 1 });
    await expect(busy.service.anonymizeUser(USER_ID, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(busy.sessions.revokeAllUserSessions).not.toHaveBeenCalled();
  });
});
