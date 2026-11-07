/**
 * Migration 1725500000000-DropUsersRefreshToken (B8, AUTH-3).
 *
 * A QueryRunner double records the SQL; no database is touched. The
 * schema result on the dev database is checked live after the run.
 */

import { QueryRunner } from 'typeorm';
import { DropUsersRefreshToken1725500000000 } from './1725500000000-DropUsersRefreshToken';

function runner() {
  const issued: string[] = [];
  const query = jest.fn(async (sql: string) => void issued.push(sql.replace(/\s+/g, ' ').trim()));
  return { qr: { query } as unknown as QueryRunner, issued };
}

describe('DropUsersRefreshToken1725500000000', () => {
  const m = new DropUsersRefreshToken1725500000000();

  it('up drops only users.refresh_token, idempotently', async () => {
    const r = runner();
    await m.up(r.qr);
    expect(r.issued).toEqual(['ALTER TABLE "users" DROP COLUMN IF EXISTS "refresh_token"']);
  });

  it('down restores it as a nullable column without data, idempotently', async () => {
    const r = runner();
    await m.down(r.qr);
    expect(r.issued).toEqual(['ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "refresh_token" character varying']);
    expect(r.issued[0]).not.toMatch(/NOT NULL|DEFAULT|UPDATE/);
  });

  it('has the TypeORM name of its class and timestamp', () => {
    expect(m.name).toBe('DropUsersRefreshToken1725500000000');
  });
});
