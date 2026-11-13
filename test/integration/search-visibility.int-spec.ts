/**
 * ============================================================
 * ACR-022 / T-SEC-022 — search visibility against real PostgreSQL
 * ============================================================
 *
 * Run:  npm run test:integration
 *
 * The unit spec (src/common/tests/acr-022-search.spec.ts) checks which SQL
 * and parameters the services send. This runs the real pieces that a double
 * cannot: pg_trgm similarity, soft-deleted rows, and LIKE escapes.
 *
 * Uses the throwaway database MIN_MART_TEST_SEARCH in the Docker cluster,
 * created in beforeAll and dropped in afterAll, with the same guards as
 * sessions-rotation.int-spec.ts. Suites run in band, one at a time.
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

import { SearchService } from '../../src/search/search.service';
import { escapeLike } from '../../src/common/utils/escape-like';

dotenv.config();

const TEST_DB = 'MIN_MART_TEST_SEARCH';
const HOST = process.env.DB_HOST ?? '';
const PORT = Number(process.env.DB_PORT);

if (!['localhost', '127.0.0.1'].includes(HOST) || PORT !== 5433) {
  throw new Error(
    `Integration tests run only against the Docker cluster on localhost:5433 (got ${HOST}:${PORT}).`,
  );
}
if (process.env.DB_DATABASE === TEST_DB) {
  throw new Error(
    `DB_DATABASE must not be ${TEST_DB}; the test database is created and dropped here.`,
  );
}

const credentials = {
  type: 'postgres' as const,
  host: HOST,
  port: PORT,
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
};

let admin: DataSource;
let ds: DataSource;
let search: SearchService;

/** The ILIKE the public product list runs (products.service.ts findAll), with the escaped user text. */
async function listByName(text: string): Promise<string[]> {
  const rows: { name: string }[] = await ds.query(
    `SELECT name FROM products
      WHERE status = 'ACTIVE' AND deleted_at IS NULL
        AND (name ILIKE $1 OR description ILIKE $1)
      ORDER BY name`,
    [`%${escapeLike(text)}%`],
  );
  return rows.map((r) => r.name);
}

beforeAll(async () => {
  admin = new DataSource({ ...credentials, database: 'postgres' });
  await admin.initialize();
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  ds = new DataSource({ ...credentials, database: TEST_DB, logging: false });
  await ds.initialize();
  await ds.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  // Only the columns the suggestion query reads, with the real names.
  await ds.query(`
    CREATE TABLE products (
      id serial PRIMARY KEY,
      name varchar(255) NOT NULL,
      description text,
      status varchar(20) NOT NULL DEFAULT 'ACTIVE',
      deleted_at timestamp NULL
    )`);
  await ds.query(`
    INSERT INTO products (name, description, status, deleted_at) VALUES
      ('Basmati Rice Loose Premium Kg', 'চাল', 'ACTIVE', NULL),
      ('Kesari Rasmalai', 'sweet', 'ACTIVE', NULL),
      ('Nandini Standardized Fresh Milk | Pouch', 'milk', 'ACTIVE', NULL),
      ('fresh milk', 'old test product', 'ACTIVE', now()),
      ('FRESH_MILK', 'old test product', 'ACTIVE', now()),
      ('milk', 'hidden product', 'INACTIVE', NULL),
      ('Milk Powder Draft', 'draft', 'DRAFT', NULL),
      ('100% Pure Ghee', 'ghee', 'ACTIVE', NULL)`);

  // getSuggestions uses only the DataSource (and the repository as a fallback
  // when pg_trgm finds nothing, which these cases never reach).
  const unusedRepo = {} as never;
  search = new SearchService(
    unusedRepo,
    unusedRepo,
    unusedRepo,
    unusedRepo,
    ds,
  );
});

afterAll(async () => {
  if (ds?.isInitialized) await ds.destroy();
  if (admin?.isInitialized) {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    await admin.destroy();
  }
});

describe('GET /search/suggestions (getSuggestions)', () => {
  it('never offers soft-deleted or non-ACTIVE products (live leak: milk, FRESH_MILK, fresh milk)', async () => {
    const names = await search.getSuggestions('milk');
    expect(names).toContain('Nandini Standardized Fresh Milk | Pouch');
    expect(names).not.toContain('fresh milk');
    expect(names).not.toContain('FRESH_MILK');
    expect(names).not.toContain('milk');
    expect(names).not.toContain('Milk Powder Draft');
  });

  it('still finds normal products, also with a typo (rice, rasmal, rasmlai)', async () => {
    expect(await search.getSuggestions('rice')).toContain(
      'Basmati Rice Loose Premium Kg',
    );
    expect(await search.getSuggestions('rasmal')).toContain('Kesari Rasmalai');
    expect(await search.getSuggestions('rasmlai')).toContain('Kesari Rasmalai');
  });
});

describe('ILIKE with escaped user text (the /products?search= pattern)', () => {
  it('"%" matches only names that contain a percent sign, not every product', async () => {
    expect(await listByName('%')).toEqual(['100% Pure Ghee']);
  });

  it('"_" is a literal underscore, not "any character"', async () => {
    expect(await listByName('FRESH_MILK')).toEqual([]);
    expect(await listByName('fresh milk')).toEqual([
      'Nandini Standardized Fresh Milk | Pouch',
    ]);
  });

  it('ordinary words behave as before (rice, rasmal, a Bangla word in the description)', async () => {
    expect(await listByName('rice')).toEqual(['Basmati Rice Loose Premium Kg']);
    expect(await listByName('rasmal')).toEqual(['Kesari Rasmalai']);
    expect(await listByName('চাল')).toEqual(['Basmati Rice Loose Premium Kg']);
  });
});
