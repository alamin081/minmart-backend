/**
 * B5 — every revocation records WHY (07-SECURITY-TEST-PLAN §3).
 *
 *   §3.5  suspension / deactivation → ACCOUNT_SUSPENDED
 *   §3.10 architecture guard: no production call site revokes without a
 *         reason. (The plan's original 3.10 asked for a cache invalidation
 *         after each revoke; there is no session cache — decision B1.6 (ক) —
 *         so the guard checks the reason instead.)
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import { UsersService } from '../../users/users.service';
import { User } from '../../users/entities/user.entity';
import { Order } from '../../orders/entities/order.entity';
import { AuditService } from '../../audit/audit.service';
import { SessionsService } from '../sessions.service';
import { UserAddressesService } from '../../user-addresses/user-addresses.service';
import { SessionRevocationReason } from '../session.constants';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { Role } from '../../common/enums/role.enum';

const SRC = join(__dirname, '../..');

describe('UsersService.updateStatus — revocation reason (§3.5)', () => {
  async function build() {
    const sessionsService = { revokeAllUserSessions: jest.fn().mockResolvedValue(2) };
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 5, role: Role.USER, status: AccountStatus.ACTIVE }),
      save: jest.fn((e) => Promise.resolve(e)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Order), useValue: { createQueryBuilder: jest.fn() } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionsService, useValue: sessionsService },
        { provide: UserAddressesService, useValue: { findByUser: jest.fn() } },
      ],
    }).compile();
    return { service: moduleRef.get(UsersService), sessionsService };
  }

  it.each([AccountStatus.SUSPENDED, AccountStatus.INACTIVE])('%s → every session revoked with ACCOUNT_SUSPENDED', async (status) => {
    const t = await build();
    await t.service.updateStatus(5, { status });
    expect(t.sessionsService.revokeAllUserSessions).toHaveBeenCalledWith(5, SessionRevocationReason.ACCOUNT_SUSPENDED);
  });

  it('re-activation revokes nothing', async () => {
    const t = await build();
    await t.service.updateStatus(5, { status: AccountStatus.ACTIVE });
    expect(t.sessionsService.revokeAllUserSessions).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════

/** Production .ts files under src/ (no tests, no migrations). */
function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return ['tests', 'migrations'].includes(name) ? [] : productionFiles(p);
    return p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

/** Each `this.<x>.<method>(…)` call with its full argument text (balanced parentheses). */
function calls(source: string, method: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`\\.${method}\\(`, 'g');
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
    }
    out.push(source.slice(m.index + m[0].length, i - 1));
  }
  return out;
}

describe('architecture guard — every revocation names a reason (§3.10)', () => {
  const sites = productionFiles(SRC).flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return ['revokeAllUserSessions', 'revokeSession', 'revokeOwnSession'].flatMap((m) =>
      calls(text, m).map((args) => ({ where: `${relative(SRC, file)} ${m}(${args.replace(/\s+/g, ' ')})`, args })),
    );
  });

  it('finds the known call sites (the scan itself works)', () => {
    expect(sites.length).toBeGreaterThanOrEqual(10);
    expect(sites.some((s) => s.where.startsWith('users'))).toBe(true);
  });

  it('no call site relies on the default/NULL reason', () => {
    const missing = sites.filter((s) => !/SessionRevocationReason\.[A-Z_]+/.test(s.args)).map((s) => s.where);
    expect(missing).toEqual([]);
  });
});
