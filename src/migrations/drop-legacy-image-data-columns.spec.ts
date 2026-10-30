/**
 * ============================================================
 * Migration 1722800000000-DropLegacyImageDataColumns
 * ============================================================
 *
 * The precondition must survive a database in either state: columns
 * still present (the original intent) or already dropped by
 * synchronize (what actually happened here). A QueryRunner double
 * records every statement, so the test asserts on the SQL the
 * migration would issue without touching a database.
 */

import { QueryRunner } from 'typeorm';
import { DropLegacyImageDataColumns1722800000000 } from './1722800000000-DropLegacyImageDataColumns';

const TABLES = ['product_images', 'category_images', 'collections', 'promo_banners'];

interface Issued {
  sql: string;
  params?: unknown[];
}

/**
 * @param columnPresent which tables still have an image_data column
 * @param rowsWithData  non-null image_data row count, per table
 */
function makeQueryRunner(
  columnPresent: Record<string, boolean>,
  rowsWithData: Record<string, number> = {},
) {
  const issued: Issued[] = [];

  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    issued.push({ sql, params });

    if (sql.includes('information_schema.columns')) {
      const table = String(params?.[0]);
      return [{ exists: columnPresent[table] === true }];
    }

    if (sql.includes('count(*)')) {
      const table = TABLES.find((t) => sql.includes(`"${t}"`)) ?? '';
      return [{ count: String(rowsWithData[table] ?? 0) }];
    }

    return [];
  });

  return { runner: { query } as unknown as QueryRunner, issued, query };
}

const drops = (issued: Issued[]) => issued.filter((q) => q.sql.includes('DROP COLUMN'));
const adds = (issued: Issued[]) => issued.filter((q) => q.sql.includes('ADD COLUMN'));
const counts = (issued: Issued[]) => issued.filter((q) => q.sql.includes('count(*)'));

describe('DropLegacyImageDataColumns — up()', () => {
  const migration = new DropLegacyImageDataColumns1722800000000();

  describe('column absent from all four tables (the current database)', () => {
    const state = Object.fromEntries(TABLES.map((t) => [t, false]));

    it('completes without throwing', async () => {
      const { runner } = makeQueryRunner(state);
      await expect(migration.up(runner)).resolves.toBeUndefined();
    });

    it('issues no count query — the old version failed exactly here', async () => {
      const { runner, issued } = makeQueryRunner(state);
      await migration.up(runner);

      expect(counts(issued)).toHaveLength(0);
      expect(issued.every((q) => q.sql.includes('information_schema.columns'))).toBe(true);
    });

    it('drops nothing', async () => {
      const { runner, issued } = makeQueryRunner(state);
      await migration.up(runner);
      expect(drops(issued)).toHaveLength(0);
    });

    it('probes all four tables', async () => {
      const { runner, issued } = makeQueryRunner(state);
      await migration.up(runner);

      const probed = issued
        .filter((q) => q.sql.includes('information_schema.columns'))
        .map((q) => q.params?.[0]);
      expect(probed).toEqual(TABLES);
    });

    it('is idempotent across repeated runs', async () => {
      const first = makeQueryRunner(state);
      await migration.up(first.runner);
      const second = makeQueryRunner(state);
      await migration.up(second.runner);

      expect(drops(first.issued)).toHaveLength(0);
      expect(drops(second.issued)).toHaveLength(0);
    });
  });

  describe('column present and empty', () => {
    const state = Object.fromEntries(TABLES.map((t) => [t, true]));

    it('drops the column on every table', async () => {
      const { runner, issued } = makeQueryRunner(state);
      await migration.up(runner);

      expect(drops(issued).map((q) => q.sql)).toEqual(
        TABLES.map((t) => `ALTER TABLE "${t}" DROP COLUMN IF EXISTS "image_data"`),
      );
    });

    it('checks every table for data before dropping anything', async () => {
      const { runner, issued } = makeQueryRunner(state);
      await migration.up(runner);

      const lastCount = issued.map((q) => q.sql.includes('count(*)')).lastIndexOf(true);
      const firstDrop = issued.findIndex((q) => q.sql.includes('DROP COLUMN'));

      expect(counts(issued)).toHaveLength(4);
      expect(firstDrop).toBeGreaterThan(lastCount);
    });
  });

  describe('column present and still holding data', () => {
    const state = Object.fromEntries(TABLES.map((t) => [t, true]));

    it('aborts with a message naming the table and the row count', async () => {
      const { runner } = makeQueryRunner(state, { collections: 12 });

      await expect(migration.up(runner)).rejects.toThrow(
        /ABORT: collections still has 12 rows with non-null image_data/,
      );
    });

    it('points at the storage migration script', async () => {
      const { runner } = makeQueryRunner(state, { collections: 12 });
      await expect(migration.up(runner)).rejects.toThrow(/npm run migrate:storage/);
    });

    it('drops NOTHING — not even from tables already checked and empty', async () => {
      // product_images and category_images are checked first and are
      // empty; collections then aborts. Nothing may have been dropped.
      const { runner, issued } = makeQueryRunner(state, { collections: 12 });

      await expect(migration.up(runner)).rejects.toThrow();
      expect(drops(issued)).toHaveLength(0);
    });

    it('aborts even when only the last table holds data', async () => {
      const { runner, issued } = makeQueryRunner(state, { promo_banners: 1 });

      await expect(migration.up(runner)).rejects.toThrow(/promo_banners still has 1 rows/);
      expect(drops(issued)).toHaveLength(0);
    });
  });

  describe('mixed state — some dropped, one still populated', () => {
    it('refuses and leaves the remaining column in place', async () => {
      const { runner, issued } = makeQueryRunner(
        {
          product_images: false,
          category_images: false,
          collections: false,
          promo_banners: true,
        },
        { promo_banners: 7 },
      );

      await expect(migration.up(runner)).rejects.toThrow(/promo_banners still has 7 rows/);
      expect(drops(issued)).toHaveLength(0);
      expect(counts(issued)).toHaveLength(1);
    });

    it('drops only the table that still has an empty column', async () => {
      const { runner, issued } = makeQueryRunner({
        product_images: false,
        category_images: false,
        collections: false,
        promo_banners: true,
      });

      await migration.up(runner);

      expect(drops(issued).map((q) => q.sql)).toEqual([
        'ALTER TABLE "promo_banners" DROP COLUMN IF EXISTS "image_data"',
      ]);
    });
  });

  describe('table name handling', () => {
    it('passes the table name as a bound parameter, never interpolated', async () => {
      const { runner, issued } = makeQueryRunner(Object.fromEntries(TABLES.map((t) => [t, false])));
      await migration.up(runner);

      for (const q of issued.filter((x) => x.sql.includes('information_schema.columns'))) {
        expect(q.sql).toContain('$1');
        expect(q.params).toHaveLength(1);
        expect(TABLES).toContain(String(q.params?.[0]));
      }
    });
  });
});

describe('DropLegacyImageDataColumns — down()', () => {
  const migration = new DropLegacyImageDataColumns1722800000000();

  it('recreates all four columns as BYTEA', async () => {
    const { runner, issued } = makeQueryRunner({});
    await migration.down(runner);

    expect(adds(issued).map((q) => q.sql)).toEqual(
      TABLES.map((t) => `ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "image_data" BYTEA`),
    );
  });

  it('is idempotent — uses ADD COLUMN IF NOT EXISTS', async () => {
    const { runner, issued } = makeQueryRunner({});
    await migration.down(runner);
    expect(adds(issued).every((q) => q.sql.includes('IF NOT EXISTS'))).toBe(true);
  });

  it('restores no data — the revert is structural only', async () => {
    // Documented limitation, asserted so it cannot drift: down() issues
    // nothing but ALTER TABLE ... ADD COLUMN. No INSERT, UPDATE or COPY
    // can appear here, because there is no copy of the bytes to restore.
    const { runner, issued } = makeQueryRunner({});
    await migration.down(runner);

    expect(issued).toHaveLength(4);
    for (const q of issued) {
      expect(q.sql).toMatch(/^ALTER TABLE .* ADD COLUMN IF NOT EXISTS "image_data" BYTEA$/);
    }
  });
});
