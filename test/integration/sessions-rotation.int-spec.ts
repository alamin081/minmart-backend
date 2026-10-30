/**
 * ============================================================
 * B1 — sessions against real PostgreSQL
 * ============================================================
 *
 * Run:  npm run test:integration
 *
 * What a mocked repository cannot show: that the compare-and-set really
 * lets exactly one concurrent request win, that the grace window and
 * expiry are judged by the database clock, that a family revoke is one
 * statement, and that HardenUserSessions1725300000000 is safe on both a
 * fresh database and the pre-B1 table.
 *
 * Uses a THROWAWAY database, MIN_MART_TEST, in the Docker cluster
 * (DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD from .env). It is created in
 * beforeAll and dropped in afterAll. The suite refuses to start unless
 * the target is the Docker port on localhost, and it never connects to
 * DB_DATABASE (the main database) at all.
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { NotFoundException } from '@nestjs/common';

import { HardenUserSessions1725300000000 } from '../../src/migrations/1725300000000-HardenUserSessions';
import { SessionsService, hashRefreshToken } from '../../src/sessions/sessions.service';
import { UserSession } from '../../src/sessions/entities/user-session.entity';
import { User } from '../../src/users/entities/user.entity';
import { BcryptProvider } from '../../src/authentication/provider/bcrypt.provider';
import { AccountRecoveryService } from '../../src/authentication/account-recovery.service';
import { AddMustChangePassword1725400000000 } from '../../src/migrations/1725400000000-AddMustChangePassword';
import {
  RotationOutcome,
  SessionDeviceType,
  SessionRevocationReason,
} from '../../src/sessions/session.constants';

dotenv.config();

// ─── Safety ──────────────────────────────────────────────────

const TEST_DB = 'MIN_MART_TEST';
const HOST = process.env.DB_HOST ?? '';
const PORT = Number(process.env.DB_PORT);

if (!['localhost', '127.0.0.1'].includes(HOST) || PORT !== 5433) {
  throw new Error(
    `Integration tests run only against the Docker cluster on localhost:5433 (got ${HOST}:${PORT}).`,
  );
}
if (process.env.DB_DATABASE === TEST_DB) {
  throw new Error(`DB_DATABASE must not be ${TEST_DB}; the test database is created and dropped here.`);
}

const credentials = {
  type: 'postgres' as const,
  host: HOST,
  port: PORT,
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
};

// ─── Fixtures & helpers ──────────────────────────────────────

let admin: DataSource;
let ds: DataSource;
let svc: SessionsService;
const migration = new HardenUserSessions1725300000000();

async function up() {
  const qr = ds.createQueryRunner();
  try { await migration.up(qr); } finally { await qr.release(); }
}

async function down() {
  const qr = ds.createQueryRunner();
  try { await migration.down(qr); } finally { await qr.release(); }
}

async function dropSessionSchema() {
  await ds.query(`DROP TABLE IF EXISTS "user_sessions"`);
  await ds.query(`DROP TYPE IF EXISTS "session_device_type"`);
  await ds.query(`DROP TYPE IF EXISTS "session_revocation_reason"`);
}

/** The table exactly as synchronize created it before B1 (verified against the dev DB). */
async function createPreB1Table() {
  await ds.query(`
    CREATE TABLE "user_sessions" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "user_id" integer NOT NULL,
      "refresh_token_hash" character varying NOT NULL,
      "device_info" character varying(255),
      "ip_address" character varying(45),
      "expires_at" TIMESTAMP NOT NULL,
      "last_active_at" TIMESTAMP,
      "is_active" boolean NOT NULL DEFAULT true,
      "created_at" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_e93e031a5fed190d4789b6bfd83" PRIMARY KEY ("id"),
      CONSTRAINT "FK_e9658e959c490b0a634dfc54783" FOREIGN KEY ("user_id")
        REFERENCES "users"("id") ON DELETE CASCADE
    )`);
  await ds.query(`CREATE INDEX "IDX_e9658e959c490b0a634dfc5478" ON "user_sessions" ("user_id")`);
  await ds.query(`CREATE INDEX "IDX_dbc81ff542b1b3366bae195f2a" ON "user_sessions" ("expires_at")`);
  await ds.query(`CREATE INDEX "IDX_0c30b2278a5d31e23fcaee4887" ON "user_sessions" ("is_active")`);
}

async function columns(): Promise<string[]> {
  const rows: Array<{ column_name: string }> = await ds.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'user_sessions' ORDER BY column_name`,
  );
  return rows.map((r) => r.column_name);
}

/** Columns, indexes and constraints, as one comparable snapshot. */
async function schemaSnapshot() {
  const cols = await ds.query(
    `SELECT column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'user_sessions' ORDER BY column_name`,
  );
  const idx = await ds.query(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'user_sessions' ORDER BY indexname`,
  );
  const con = await ds.query(
    `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = '"user_sessions"'::regclass ORDER BY conname`,
  );
  return { cols, idx, con };
}

async function row(sid: string): Promise<Record<string, unknown>> {
  const rows = await ds.query(`SELECT * FROM "user_sessions" WHERE "id" = $1`, [sid]);
  return rows[0];
}

async function newSession(userId: number) {
  const sessionId = randomUUID();
  const token = `rt-${randomUUID()}`;
  await svc.createSession({
    sessionId,
    userId,
    refreshToken: token,
    deviceInfo: 'jest',
    ipAddress: '127.0.0.1',
    deviceType: SessionDeviceType.WEB,
  });
  return { sid: sessionId, token };
}

/** Push the last rotation `seconds` into the past, as if time had passed. */
async function ageRotation(sid: string, seconds: number) {
  await ds.query(
    `UPDATE "user_sessions" SET "last_rotated_at" = "last_rotated_at" - make_interval(secs => $2) WHERE "id" = $1`,
    [sid, seconds],
  );
}

/** A session as it exists before B1: bcrypt hash, alg 'bcrypt'. */
async function insertLegacyBcryptSession(userId: number, token: string): Promise<string> {
  const sid = randomUUID();
  await ds.query(
    `INSERT INTO "user_sessions"
       ("id", "user_id", "refresh_token_hash", "token_hash_alg", "token_family_id",
        "expires_at", "absolute_expires_at", "last_active_at", "is_active")
     VALUES ($1, $2, $3, 'bcrypt', $1,
             localtimestamp + interval '7 days', now() + interval '30 days', localtimestamp, true)`,
    [sid, userId, await bcrypt.hash(token, 4)],
  );
  return sid;
}

// ─── Lifecycle ───────────────────────────────────────────────

beforeAll(async () => {
  admin = new DataSource({ ...credentials, database: 'postgres' });
  await admin.initialize();
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  ds = new DataSource({
    ...credentials,
    database: TEST_DB,
    entities: [UserSession, User],
    synchronize: false,
    logging: false,
    extra: { max: 20 },
  });
  await ds.initialize();
  await ds.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  // Only what the FK needs; the real users table is not under test.
  await ds.query(`CREATE TABLE "users" ("id" SERIAL PRIMARY KEY, "phone" varchar(20))`);
  await ds.query(`INSERT INTO "users" ("phone") VALUES ('01700000001'), ('01700000002'), ('01700000003')`);

  svc = new SessionsService(
    ds.getRepository(UserSession),
    new BcryptProvider(),
    { get: (key: string) => (key === 'MAX_SESSIONS_PER_USER' ? 5 : undefined) } as never,
  );
});

afterAll(async () => {
  if (ds?.isInitialized) await ds.destroy();
  if (admin?.isInitialized) {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    await admin.destroy();
  }
});

// ═══════════════════════════════════════════════════════════════
// Migration — both starting states
// ═══════════════════════════════════════════════════════════════

const NEW_COLUMNS = [
  'absolute_expires_at', 'app_version', 'device_type', 'last_rotated_at', 'previous_token_hash',
  'revocation_reason', 'revoked_at', 'token_family_id', 'token_hash_alg',
];
const OLD_COLUMNS = [
  'created_at', 'device_info', 'expires_at', 'id', 'ip_address', 'is_active', 'last_active_at',
  'refresh_token_hash', 'user_id',
];

describe('HardenUserSessions1725300000000', () => {
  beforeEach(dropSessionSchema);

  it('state 1 — fresh database: creates the table, then the nine new columns', async () => {
    await up();

    expect(await columns()).toEqual([...OLD_COLUMNS, ...NEW_COLUMNS].sort());
    const { idx, con } = await schemaSnapshot();
    const indexNames = idx.map((i: { indexname: string }) => i.indexname);
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'PK_e93e031a5fed190d4789b6bfd83',
        'IDX_e9658e959c490b0a634dfc5478',
        'IDX_dbc81ff542b1b3366bae195f2a',
        'IDX_0c30b2278a5d31e23fcaee4887',
        'idx_user_sessions_family',
        'idx_user_sessions_user_live',
        'idx_user_sessions_cleanup',
      ]),
    );
    const conNames = con.map((c: { conname: string }) => c.conname);
    expect(conNames).toEqual(
      expect.arrayContaining([
        'PK_e93e031a5fed190d4789b6bfd83',
        'FK_e9658e959c490b0a634dfc54783',
        'CHK_user_sessions_token_hash_alg',
      ]),
    );
  });

  it('state 1 and state 2 end in the identical schema', async () => {
    await up();
    const fresh = await schemaSnapshot();

    await dropSessionSchema();
    await createPreB1Table();
    await up();
    const upgraded = await schemaSnapshot();

    expect(upgraded).toEqual(fresh);
  });

  it('is idempotent: a second up() changes nothing', async () => {
    await createPreB1Table();
    await up();
    const once = await schemaSnapshot();
    await up();
    expect(await schemaSnapshot()).toEqual(once);
  });

  it('state 2 — existing table: keeps every row and logs nobody out', async () => {
    await createPreB1Table();
    const hash = await bcrypt.hash('legacy', 4);
    const [{ id: live }] = await ds.query(
      `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "expires_at", "last_active_at", "is_active", "created_at")
       VALUES (1, $1, localtimestamp + interval '5 days', localtimestamp - interval '1 hour', true, localtimestamp - interval '2 days')
       RETURNING "id"`,
      [hash],
    );
    const [{ id: dead }] = await ds.query(
      `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "expires_at", "last_active_at", "is_active", "created_at")
       VALUES (1, $1, localtimestamp + interval '1 day', localtimestamp - interval '9 days', false, localtimestamp - interval '10 days')
       RETURNING "id"`,
      [hash],
    );

    await up();

    const [{ n }] = await ds.query(`SELECT count(*)::int AS n FROM "user_sessions"`);
    expect(n).toBe(2);

    const [l] = await ds.query(
      `SELECT "token_family_id" = "id" AS fam_is_id,
              "absolute_expires_at" = ("created_at" + interval '30 days')::timestamptz AS abs_ok,
              "revoked_at", "revocation_reason", "token_hash_alg", "device_type", "is_active",
              ("revoked_at" IS NULL AND "is_active" AND "expires_at" > localtimestamp
                 AND "absolute_expires_at" > now()) AS still_live
         FROM "user_sessions" WHERE "id" = $1`,
      [live],
    );
    expect(l).toMatchObject({
      fam_is_id: true,
      abs_ok: true,
      revoked_at: null,
      revocation_reason: null,
      token_hash_alg: 'bcrypt',
      device_type: 'web',
      is_active: true,
      still_live: true,
    });

    const [d] = await ds.query(
      `SELECT "revoked_at" = "last_active_at"::timestamptz AS revoked_at_ok, "revocation_reason", "is_active"
         FROM "user_sessions" WHERE "id" = $1`,
      [dead],
    );
    expect(d).toEqual({ revoked_at_ok: true, revocation_reason: null, is_active: false });
  });

  it('the pre-B1 image can still create sessions after up() (deploy order and rollback)', async () => {
    await createPreB1Table();
    await up();

    // Exactly the columns the pre-B1 entity knows — none of the new ones.
    const [{ id }] = await ds.query(
      `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "device_info", "ip_address",
                                    "expires_at", "last_active_at", "is_active")
       VALUES (1, $1, 'old image', '127.0.0.1', localtimestamp + interval '7 days', localtimestamp, true)
       RETURNING "id"`,
      [await bcrypt.hash('old-image-token', 4)],
    );

    const [r] = await ds.query(
      `SELECT "token_family_id" IS NOT NULL AS has_family, "token_hash_alg", "device_type",
              abs(extract(epoch FROM ("absolute_expires_at" - (now() + interval '30 days')))) < 60 AS abs_30d
         FROM "user_sessions" WHERE "id" = $1`,
      [id],
    );
    // Labelled bcrypt, which is what the old image wrote — so the new
    // code validates it and upgrades it on the next refresh.
    expect(r).toEqual({ has_family: true, token_hash_alg: 'bcrypt', device_type: 'web', abs_30d: true });
  });

  it('defaults do not leak into the backfill of existing rows', async () => {
    await createPreB1Table();
    await ds.query(
      `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "expires_at", "created_at")
       VALUES (1, 'h', localtimestamp + interval '1 day', localtimestamp - interval '20 days')`,
    );
    await up();

    const [r] = await ds.query(
      `SELECT "token_family_id" = "id" AS fam_is_id,
              "absolute_expires_at" = ("created_at" + interval '30 days')::timestamptz AS abs_from_created
         FROM "user_sessions"`,
    );
    expect(r).toEqual({ fam_is_id: true, abs_from_created: true });
  });

  it('the CHECK constraint rejects an unknown hash algorithm', async () => {
    await up();
    await expect(
      ds.query(
        `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "expires_at", "token_family_id",
                                      "absolute_expires_at", "token_hash_alg")
         VALUES (1, 'x', localtimestamp, uuid_generate_v4(), now(), 'md5')`,
      ),
    ).rejects.toThrow(/CHK_user_sessions_token_hash_alg/);
  });

  it('down() removes only what up() added — the table and every row survive', async () => {
    await createPreB1Table();
    await ds.query(
      `INSERT INTO "user_sessions" ("user_id", "refresh_token_hash", "expires_at") VALUES (1, 'h', localtimestamp + interval '1 day')`,
    );
    await up();
    await down();

    expect(await columns()).toEqual(OLD_COLUMNS);
    const [{ n }] = await ds.query(`SELECT count(*)::int AS n FROM "user_sessions"`);
    expect(n).toBe(1);
    const [{ r, d }] = await ds.query(
      `SELECT to_regtype('session_revocation_reason') AS r, to_regtype('session_device_type') AS d`,
    );
    expect([r, d]).toEqual([null, null]);

    await up(); // and it can be applied again
    expect(await columns()).toEqual([...OLD_COLUMNS, ...NEW_COLUMNS].sort());
  });
});

// ═══════════════════════════════════════════════════════════════
// SessionsService
// ═══════════════════════════════════════════════════════════════

describe('SessionsService on PostgreSQL', () => {
  beforeAll(async () => {
    await dropSessionSchema();
    await up();
  });
  beforeEach(() => ds.query(`TRUNCATE "user_sessions"`));

  describe('createSession', () => {
    it('stores only the SHA-256 of the token, with its own family and both lifetimes', async () => {
      const { sid, token } = await newSession(1);

      const [r] = await ds.query(
        `SELECT "refresh_token_hash", "token_hash_alg", "token_family_id" = "id" AS own_family,
                "device_type",
                abs(extract(epoch FROM ("expires_at" - (localtimestamp + interval '7 days')))) < 60 AS idle_7d,
                abs(extract(epoch FROM ("absolute_expires_at" - (now() + interval '30 days')))) < 60 AS abs_30d
           FROM "user_sessions" WHERE "id" = $1`,
        [sid],
      );
      expect(r).toEqual({
        refresh_token_hash: hashRefreshToken(token),
        token_hash_alg: 'sha256',
        own_family: true,
        device_type: 'web',
        idle_7d: true,
        abs_30d: true,
      });
      expect(JSON.stringify(await row(sid))).not.toContain(token);
    });

    it('evicts the oldest live session at the limit, in one statement, as SESSION_LIMIT', async () => {
      const first = await newSession(2);
      await ds.query(
        `UPDATE "user_sessions" SET "last_active_at" = localtimestamp - interval '1 day' WHERE "id" = $1`,
        [first.sid],
      );
      for (let i = 0; i < 4; i++) await newSession(2);

      await newSession(2); // the sixth

      const [{ live }] = await ds.query(
        `SELECT count(*)::int AS live FROM "user_sessions" WHERE "user_id" = 2 AND "revoked_at" IS NULL`,
      );
      expect(live).toBe(5);
      expect(await row(first.sid)).toMatchObject({
        is_active: false,
        revocation_reason: SessionRevocationReason.SESSION_LIMIT,
      });
    });
  });

  describe('rotateSession — compare-and-set', () => {
    it('rotates the current token and records what it replaced', async () => {
      const { sid, token } = await newSession(1);

      expect(await svc.rotateSession(sid, token, 'next-1')).toBe(RotationOutcome.ROTATED);

      expect(await row(sid)).toMatchObject({
        refresh_token_hash: hashRefreshToken('next-1'),
        previous_token_hash: hashRefreshToken(token),
      });
      expect((await row(sid)).last_rotated_at).not.toBeNull();
    });

    it('follows a chain of rotations in normal use', async () => {
      const { sid, token } = await newSession(1);
      expect(await svc.rotateSession(sid, token, 't1')).toBe(RotationOutcome.ROTATED);
      expect(await svc.rotateSession(sid, 't1', 't2')).toBe(RotationOutcome.ROTATED);
      expect(await svc.rotateSession(sid, 't2', 't3')).toBe(RotationOutcome.ROTATED);
    });

    it('two simultaneous refreshes: exactly one wins, the other is a grace replay', async () => {
      const { sid, token } = await newSession(1);

      const outcomes = await Promise.all([
        svc.rotateSession(sid, token, 'tab-A'),
        svc.rotateSession(sid, token, 'tab-B'),
      ]);

      expect([...outcomes].sort()).toEqual([RotationOutcome.GRACE, RotationOutcome.ROTATED]);
      const winner = outcomes[0] === RotationOutcome.ROTATED ? 'tab-A' : 'tab-B';
      expect((await row(sid)).refresh_token_hash).toBe(hashRefreshToken(winner));
    });

    it('ten simultaneous refreshes: still exactly one winner', async () => {
      const { sid, token } = await newSession(1);
      const next = Array.from({ length: 10 }, (_, i) => `next-${i}`);

      const outcomes = await Promise.all(next.map((n) => svc.rotateSession(sid, token, n)));

      expect(outcomes.filter((o) => o === RotationOutcome.ROTATED)).toHaveLength(1);
      expect(outcomes.filter((o) => o === RotationOutcome.GRACE)).toHaveLength(9);
      const winner = next[outcomes.indexOf(RotationOutcome.ROTATED)];
      expect((await row(sid)).refresh_token_hash).toBe(hashRefreshToken(winner));
    });
  });

  describe('grace window and reuse detection', () => {
    it('a retry inside 15 s is GRACE and changes nothing — not even the expiry', async () => {
      const { sid, token } = await newSession(1);
      await svc.rotateSession(sid, token, 't1');
      const before = await row(sid);

      expect(await svc.rotateSession(sid, token, 'never-issued')).toBe(RotationOutcome.GRACE);

      expect(await row(sid)).toEqual(before);
    });

    it('the replaced token after 15 s is reuse: the family is revoked as REUSE_DETECTED', async () => {
      const { sid, token } = await newSession(1);
      await svc.rotateSession(sid, token, 't1');
      await ageRotation(sid, 16);

      expect(await svc.rotateSession(sid, token, 'attacker')).toBe(RotationOutcome.REUSE_DETECTED);

      expect(await row(sid)).toMatchObject({
        is_active: false,
        revocation_reason: SessionRevocationReason.REUSE_DETECTED,
      });
      expect((await row(sid)).revoked_at).not.toBeNull();
      // The legitimate holder's current token dies with the family.
      expect(await svc.rotateSession(sid, 't1', 't2')).toBe(RotationOutcome.INVALID);
      expect(await svc.isSessionActive(sid)).toBe(false);
    });

    it('reuse on one session leaves the same user\'s other sessions untouched', async () => {
      const a = await newSession(1);
      const b = await newSession(1);
      await svc.rotateSession(a.sid, a.token, 'a1');
      await ageRotation(a.sid, 16);

      expect(await svc.rotateSession(a.sid, a.token, 'x')).toBe(RotationOutcome.REUSE_DETECTED);

      expect(await svc.isSessionActive(b.sid)).toBe(true);
      expect(await svc.rotateSession(b.sid, b.token, 'b1')).toBe(RotationOutcome.ROTATED);
    });

    it('inside the window, a session revoked meanwhile is INVALID, not GRACE', async () => {
      const { sid, token } = await newSession(1);
      await svc.rotateSession(sid, token, 't1');
      await svc.revokeSession(sid, SessionRevocationReason.USER_LOGOUT);

      expect(await svc.rotateSession(sid, token, 'x')).toBe(RotationOutcome.INVALID);
      expect((await row(sid)).revocation_reason).toBe(SessionRevocationReason.USER_LOGOUT);
    });

    it('an unknown token or unknown session is INVALID with no family action', async () => {
      const { sid } = await newSession(1);

      expect(await svc.rotateSession(sid, 'never-issued', 'x')).toBe(RotationOutcome.INVALID);
      expect(await svc.rotateSession(randomUUID(), 'whatever', 'x')).toBe(RotationOutcome.INVALID);
      expect(await svc.isSessionActive(sid)).toBe(true);
    });
  });

  describe('expiry', () => {
    it('idle expiry: an expired session cannot rotate', async () => {
      const { sid, token } = await newSession(1);
      await ds.query(
        `UPDATE "user_sessions" SET "expires_at" = localtimestamp - interval '1 minute' WHERE "id" = $1`,
        [sid],
      );
      expect(await svc.rotateSession(sid, token, 'x')).toBe(RotationOutcome.INVALID);
    });

    it('absolute expiry: past the ceiling, rotation is refused even with idle time left', async () => {
      const { sid, token } = await newSession(1);
      await ds.query(
        `UPDATE "user_sessions" SET "absolute_expires_at" = now() - interval '1 minute' WHERE "id" = $1`,
        [sid],
      );
      expect(await svc.rotateSession(sid, token, 'x')).toBe(RotationOutcome.INVALID);
    });

    it('rotation slides idle expiry but never past the absolute ceiling', async () => {
      const { sid, token } = await newSession(1);
      await ds.query(
        `UPDATE "user_sessions" SET "absolute_expires_at" = now() + interval '1 day' WHERE "id" = $1`,
        [sid],
      );

      await svc.rotateSession(sid, token, 't1');

      const [{ clamped, abs_unchanged }] = await ds.query(
        `SELECT "expires_at" = "absolute_expires_at"::timestamp AS clamped,
                abs(extract(epoch FROM ("absolute_expires_at" - (now() + interval '1 day')))) < 60 AS abs_unchanged
           FROM "user_sessions" WHERE "id" = $1`,
        [sid],
      );
      expect(clamped).toBe(true);
      expect(abs_unchanged).toBe(true);
    });
  });

  describe('bcrypt → sha256, without logging anyone out', () => {
    it('accepts a pre-B1 bcrypt session once and upgrades it in place', async () => {
      const sid = await insertLegacyBcryptSession(3, 'legacy-token');

      expect(await svc.rotateSession(sid, 'legacy-token', 'modern-1')).toBe(RotationOutcome.ROTATED);

      expect(await row(sid)).toMatchObject({
        token_hash_alg: 'sha256',
        refresh_token_hash: hashRefreshToken('modern-1'),
        previous_token_hash: hashRefreshToken('legacy-token'),
      });
      expect(await svc.rotateSession(sid, 'modern-1', 'modern-2')).toBe(RotationOutcome.ROTATED);
    });

    it('the upgrade has a grace window and reuse detection like any rotation', async () => {
      const sid = await insertLegacyBcryptSession(3, 'legacy-token');
      await svc.rotateSession(sid, 'legacy-token', 'modern-1');

      expect(await svc.rotateSession(sid, 'legacy-token', 'x')).toBe(RotationOutcome.GRACE);
      await ageRotation(sid, 16);
      expect(await svc.rotateSession(sid, 'legacy-token', 'x')).toBe(RotationOutcome.REUSE_DETECTED);
    });

    it('a wrong token on a bcrypt session is INVALID and leaves it on bcrypt', async () => {
      const sid = await insertLegacyBcryptSession(3, 'legacy-token');

      expect(await svc.rotateSession(sid, 'not-the-token', 'x')).toBe(RotationOutcome.INVALID);
      expect((await row(sid)).token_hash_alg).toBe('bcrypt');
    });

    it('simultaneous first refreshes of a bcrypt session: exactly one upgrades it', async () => {
      const sid = await insertLegacyBcryptSession(3, 'legacy-token');

      const outcomes = await Promise.all(
        Array.from({ length: 5 }, (_, i) => svc.rotateSession(sid, 'legacy-token', `m-${i}`)),
      );

      expect(outcomes.filter((o) => o === RotationOutcome.ROTATED)).toHaveLength(1);
      expect(outcomes.filter((o) => o === RotationOutcome.GRACE)).toHaveLength(4);
    });

    it('once upgraded, a token sharing the first 72 bytes no longer passes', async () => {
      const prefix = 'p'.repeat(72);
      const sid = await insertLegacyBcryptSession(3, `${prefix}-issued`);

      // bcrypt cannot tell these apart, so the transitional row accepts it...
      expect(await svc.rotateSession(sid, `${prefix}-other`, 'modern-1')).toBe(RotationOutcome.ROTATED);
      // ...but after the upgrade the comparison is over the whole string.
      expect(await svc.rotateSession(sid, `${prefix}-issued`, 'x')).toBe(RotationOutcome.INVALID);
    });
  });

  describe('revocation writes both is_active and revoked_at', () => {
    it('revokeSession: sets both, keeps the first time and reason, and only 404s for a missing row', async () => {
      const { sid } = await newSession(1);

      await svc.revokeSession(sid, SessionRevocationReason.ADMIN_REVOKED);
      const first = await row(sid);
      expect(first).toMatchObject({ is_active: false, revocation_reason: SessionRevocationReason.ADMIN_REVOKED });
      expect(first.revoked_at).not.toBeNull();

      await svc.revokeSession(sid, SessionRevocationReason.USER_LOGOUT); // no throw
      expect(await row(sid)).toMatchObject({
        revoked_at: first.revoked_at,
        revocation_reason: SessionRevocationReason.ADMIN_REVOKED,
      });

      await expect(svc.revokeSession(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('revokeAllUserSessions: every live session of that user, with the reason, and no one else', async () => {
      await newSession(1);
      await newSession(1);
      const other = await newSession(2);

      expect(await svc.revokeAllUserSessions(1, SessionRevocationReason.PASSWORD_RESET)).toBe(2);

      const reasons = await ds.query(
        `SELECT DISTINCT "revocation_reason" FROM "user_sessions" WHERE "user_id" = 1`,
      );
      expect(reasons).toEqual([{ revocation_reason: SessionRevocationReason.PASSWORD_RESET }]);
      expect(await svc.isSessionActive(other.sid)).toBe(true);
    });

    it('a caller that passes no reason still revokes (reason stays NULL)', async () => {
      const { sid } = await newSession(1);
      expect(await svc.revokeAllUserSessions(1)).toBe(1);
      expect(await row(sid)).toMatchObject({ is_active: false, revocation_reason: null });
    });
  });

  // ── B5 ──────────────────────────────────────────────────────
  describe('B5 — own-session revoke, listing, reasons', () => {
    it('revokeOwnSession: own live session → true, written with the reason', async () => {
      const { sid } = await newSession(1);
      expect(await svc.revokeOwnSession(1, sid, SessionRevocationReason.USER_LOGOUT)).toBe(true);
      expect(await row(sid)).toMatchObject({ is_active: false, revocation_reason: SessionRevocationReason.USER_LOGOUT });
      expect((await row(sid)).revoked_at).not.toBeNull();
    });

    it("revokeOwnSession: someone else's session → false, and their row is untouched", async () => {
      const victim = await newSession(2);
      const before = await row(victim.sid);
      expect(await svc.revokeOwnSession(1, victim.sid, SessionRevocationReason.USER_LOGOUT)).toBe(false);
      expect(await row(victim.sid)).toEqual(before);
      expect(await svc.isSessionActive(victim.sid)).toBe(true);
    });

    it('revokeOwnSession: unknown id and already-revoked session → false (indistinguishable)', async () => {
      const { sid } = await newSession(1);
      await svc.revokeSession(sid, SessionRevocationReason.ADMIN_REVOKED);
      expect(await svc.revokeOwnSession(1, sid, SessionRevocationReason.USER_LOGOUT)).toBe(false);
      expect(await row(sid)).toMatchObject({ revocation_reason: SessionRevocationReason.ADMIN_REVOKED });
      expect(await svc.revokeOwnSession(1, randomUUID(), SessionRevocationReason.USER_LOGOUT)).toBe(false);
    });

    it('getActiveSessions: device_type and app_version included; no hash, family or revocation columns', async () => {
      await newSession(1);
      // What the client receives: the serialised row (TypeORM leaves unselected
      // columns as undefined own properties, which JSON drops).
      const [s] = JSON.parse(JSON.stringify(await svc.getActiveSessions(1)));
      expect(s).toMatchObject({ device_type: SessionDeviceType.WEB, app_version: null });
      for (const hidden of ['refresh_token_hash', 'previous_token_hash', 'token_family_id', 'token_hash_alg', 'revoked_at', 'revocation_reason', 'user_id']) {
        expect(s).not.toHaveProperty(hidden);
      }
    });

    it.each([
      SessionRevocationReason.USER_LOGOUT_ALL,
      SessionRevocationReason.PASSWORD_CHANGED,
      SessionRevocationReason.ACCOUNT_SUSPENDED,
      SessionRevocationReason.ROLE_CHANGED,
    ])('revokeAllUserSessions writes %s for every live session of that user only', async (reason) => {
      const a = await newSession(1);
      const b = await newSession(1);
      const other = await newSession(2);
      expect(await svc.revokeAllUserSessions(1, reason)).toBe(2);
      expect(await row(a.sid)).toMatchObject({ revocation_reason: reason, is_active: false });
      expect(await row(b.sid)).toMatchObject({ revocation_reason: reason, is_active: false });
      expect(await svc.isSessionActive(other.sid)).toBe(true);
    });
  });
});

// ═══════════════════════════════════════════════════════════════
// B5b — must_change_password migration, account recovery, listing filter
// ═══════════════════════════════════════════════════════════════

describe('AddMustChangePassword1725400000000', () => {
  const m = new AddMustChangePassword1725400000000();
  const run = async (dir: 'up' | 'down') => {
    const qr = ds.createQueryRunner();
    try { await m[dir](qr); } finally { await qr.release(); }
  };
  const column = async () =>
    (await ds.query(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'must_change_password'`,
    ))[0];

  beforeAll(() => ds.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "must_change_password"`));

  it('existing users all get false — nobody is affected by the migration', async () => {
    const before: Array<{ n: number }> = await ds.query(`SELECT count(*)::int AS n FROM "users"`);
    expect(before[0].n).toBeGreaterThan(0);
    expect(await column()).toBeUndefined();

    await run('up');

    expect(await column()).toEqual({ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' });
    const flags = await ds.query(`SELECT DISTINCT "must_change_password" AS f FROM "users"`);
    expect(flags).toEqual([{ f: false }]);
  });

  it('a user created later also defaults to false', async () => {
    const [row] = await ds.query(`INSERT INTO "users" ("phone") VALUES ('01700000099') RETURNING "must_change_password" AS f`);
    expect(row.f).toBe(false);
    await ds.query(`DELETE FROM "users" WHERE "phone" = '01700000099'`);
  });

  it('up is idempotent; down removes only the column and is idempotent; up again restores it', async () => {
    await run('up');
    const cols = async () => (await ds.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users' ORDER BY 1`,
    )).map((r: { column_name: string }) => r.column_name);
    const withCol = await cols();
    await run('down');
    expect(await column()).toBeUndefined();
    expect(await cols()).toEqual(withCol.filter((c: string) => c !== 'must_change_password'));
    await run('down');
    await run('up');
    expect(await cols()).toEqual(withCol);
  });
});

describe('AccountRecoveryService on PostgreSQL', () => {
  let recovery: AccountRecoveryService;
  const audit = { log: jest.fn() };

  beforeAll(async () => {
    for (const col of ['password varchar', 'role varchar', 'status varchar', 'refresh_token varchar', 'password_reset_token varchar', 'password_reset_expires timestamp',
                       // present on the real table: soft-delete filter and @UpdateDateColumn
                       'deleted_at timestamp', 'updated_at timestamp NOT NULL DEFAULT now()']) {
      await ds.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS ${col}`);
    }
    await ds.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false`);
    await ds.query(`UPDATE "users" SET "password" = 'old-hash', "role" = 'user', "status" = 'active',
                    "refresh_token" = 'legacy', "password_reset_token" = 'pending', "password_reset_expires" = now() + interval '1 hour'`);
    recovery = new AccountRecoveryService(ds.getRepository(User), new BcryptProvider(), svc, audit as never);
  });
  beforeEach(() => ds.query(`TRUNCATE "user_sessions"`));

  const user = async (id: number) => (await ds.query(`SELECT * FROM "users" WHERE "id" = $1`, [id]))[0];

  it('admin reset: bcrypt hash stored (never the plaintext), flag set, reset/legacy tokens voided, sessions revoked', async () => {
    const live = await newSession(2);
    const other = await newSession(3);

    const res = await recovery.adminResetPassword(1, 2, '127.0.0.1');

    const row = await user(2);
    expect(row.password).not.toBe(res.temporary_password);
    expect(row.password).not.toContain(res.temporary_password);
    expect(await bcrypt.compare(res.temporary_password, row.password)).toBe(true);
    expect(row).toMatchObject({ must_change_password: true, password_reset_token: null, password_reset_expires: null, refresh_token: null });
    expect((await row2(live.sid)).revocation_reason).toBe(SessionRevocationReason.PASSWORD_RESET);
    expect(await svc.isSessionActive(other.sid)).toBe(true);
    expect(await recovery.mustChangePassword(2)).toBe(true);
    expect(JSON.stringify(await ds.query(`SELECT * FROM "users"`))).not.toContain(res.temporary_password);
  });

  it('setOwnPassword clears the flag and writes the new hash', async () => {
    await recovery.setOwnPassword(2, 'user-chosen-hash');
    expect(await user(2)).toMatchObject({ must_change_password: false, password: 'user-chosen-hash' });
    expect(await recovery.mustChangePassword(2)).toBe(false);
  });

  it('other users are untouched by a reset', async () => {
    expect(await user(3)).toMatchObject({ must_change_password: false, password: 'old-hash', refresh_token: 'legacy' });
  });

  async function row2(sid: string) { return row(sid); }
});

describe('getActiveSessions — only valid, live sessions (B5b)', () => {
  beforeEach(() => ds.query(`TRUNCATE "user_sessions"`));

  it('idle-expired and absolute-expired sessions are not listed; live ones are', async () => {
    const live = await newSession(1);
    const idle = await newSession(1);
    const absolute = await newSession(1);
    const revoked = await newSession(1);
    await ds.query(`UPDATE "user_sessions" SET "expires_at" = localtimestamp - interval '1 minute' WHERE "id" = $1`, [idle.sid]);
    await ds.query(`UPDATE "user_sessions" SET "absolute_expires_at" = now() - interval '1 minute' WHERE "id" = $1`, [absolute.sid]);
    await svc.revokeSession(revoked.sid, SessionRevocationReason.USER_LOGOUT);

    const ids = (await svc.getActiveSessions(1)).map((s) => s.id);
    expect(ids).toEqual([live.sid]);
  });
});

describe('isSessionActive / findLiveSessionIds — expiry enforced (B7)', () => {
  beforeEach(() => ds.query(`TRUNCATE "user_sessions"`));

  /** live, idle-expired, absolute-expired, revoked, is_active=false — one of each. */
  async function fiveKinds() {
    const live = await newSession(1);
    const idle = await newSession(1);
    const absolute = await newSession(2);
    const revoked = await newSession(2);
    const inactive = await newSession(3);
    await ds.query(`UPDATE "user_sessions" SET "expires_at" = localtimestamp - interval '1 second' WHERE "id" = $1`, [idle.sid]);
    await ds.query(`UPDATE "user_sessions" SET "absolute_expires_at" = now() - interval '1 second' WHERE "id" = $1`, [absolute.sid]);
    await svc.revokeSession(revoked.sid, SessionRevocationReason.USER_LOGOUT);
    await ds.query(`UPDATE "user_sessions" SET "is_active" = false WHERE "id" = $1`, [inactive.sid]);
    return { live, idle, absolute, revoked, inactive };
  }

  it('isSessionActive: only the live session is active (idle expiry and absolute expiry now count)', async () => {
    const k = await fiveKinds();
    expect(await svc.isSessionActive(k.live.sid)).toBe(true);
    expect(await svc.isSessionActive(k.idle.sid)).toBe(false);
    expect(await svc.isSessionActive(k.absolute.sid)).toBe(false);
    expect(await svc.isSessionActive(k.revoked.sid)).toBe(false);
    expect(await svc.isSessionActive(k.inactive.sid)).toBe(false);
  });

  it('the boundary is the database clock: expiring one second from now is still active', async () => {
    const s = await newSession(1);
    await ds.query(`UPDATE "user_sessions" SET "expires_at" = localtimestamp + interval '1 second', "absolute_expires_at" = now() + interval '1 second' WHERE "id" = $1`, [s.sid]);
    expect(await svc.isSessionActive(s.sid)).toBe(true);
  });

  it('unknown or malformed ids are simply not active (no database error)', async () => {
    expect(await svc.isSessionActive(randomUUID())).toBe(false);
    expect(await svc.isSessionActive('not-a-uuid')).toBe(false);
    expect(await svc.isSessionActive('')).toBe(false);
    expect(await svc.isSessionActive(undefined as never)).toBe(false);
  });

  it('a NULL expiry (if one ever appeared) is treated as expired, not as live', async () => {
    const s = await newSession(1);
    // absolute_expires_at is NOT NULL in the schema; drop it for this probe only
    await ds.query(`ALTER TABLE "user_sessions" ALTER COLUMN "absolute_expires_at" DROP NOT NULL`);
    try {
      await ds.query(`UPDATE "user_sessions" SET "absolute_expires_at" = NULL WHERE "id" = $1`, [s.sid]);
      expect(await svc.isSessionActive(s.sid)).toBe(false);
      expect(await svc.findLiveSessionIds([s.sid])).toEqual(new Set());
    } finally {
      await ds.query(`DELETE FROM "user_sessions" WHERE "absolute_expires_at" IS NULL`);
      await ds.query(`ALTER TABLE "user_sessions" ALTER COLUMN "absolute_expires_at" SET NOT NULL`);
    }
  });

  it('findLiveSessionIds: one query answers for many sessions with the same rule', async () => {
    const k = await fiveKinds();
    const all = [k.live, k.idle, k.absolute, k.revoked, k.inactive].map((s) => s.sid);
    const spy = jest.spyOn(ds.getRepository(UserSession), 'query');
    try {
      const live = await svc.findLiveSessionIds([...all, k.live.sid, randomUUID(), 'garbage']);
      expect(live).toEqual(new Set([k.live.sid]));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('findLiveSessionIds agrees with isSessionActive for every session', async () => {
    const k = await fiveKinds();
    const all = [k.live, k.idle, k.absolute, k.revoked, k.inactive].map((s) => s.sid);
    const live = await svc.findLiveSessionIds(all);
    for (const id of all) expect(live.has(id)).toBe(await svc.isSessionActive(id));
  });

  it('findLiveSessionIds with nothing valid asks nothing', async () => {
    const spy = jest.spyOn(ds.getRepository(UserSession), 'query');
    try {
      expect(await svc.findLiveSessionIds([])).toEqual(new Set());
      expect(await svc.findLiveSessionIds(['x', ''])).toEqual(new Set());
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('a database error is thrown, not reported as "nothing live" (the sweep must tell them apart)', async () => {
    const s = await newSession(1);
    const spy = jest.spyOn(ds.getRepository(UserSession), 'query').mockRejectedValueOnce(new Error('connection lost'));
    try {
      await expect(svc.findLiveSessionIds([s.sid])).rejects.toThrow('connection lost');
    } finally {
      spy.mockRestore();
    }
  });
});
