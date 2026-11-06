/**
 * T0 — catalog queries that ran against the wrong table or showed
 * inactive products (ACR-006, audit E6).
 *
 * Verified read-only on the dev database (2026-11-06): the legacy
 * `inventory` table exists but has 0 rows; stock lives in
 * `warehouse_stock` (entity WarehouseStock).
 */

// CategoriesService imports StorageService, whose module pulls the ESM-only
// `uuid` build; it is unused here.
jest.mock('../../storage/storage.service', () => ({ StorageService: class StorageService {} }));

import { ProductsService } from '../../products/products.service';
import { SearchService } from '../../search/search.service';
import { CategoriesService } from '../../categories/categories.service';

/** A query-builder double that records every SQL fragment it is given. */
function recordingQb(sql: string[]) {
  const qb: any = new Proxy(
    {},
    {
      get: (_t, prop: string) => {
        if (prop === 'then') return undefined;
        if (prop === 'getManyAndCount') return async () => [[], 0];
        if (prop === 'getMany' || prop === 'getRawMany') return async () => [];
        if (prop === 'getRawOne' || prop === 'getOne') return async () => null;
        return (...args: unknown[]) => {
          for (const a of args) if (typeof a === 'string') sql.push(a);
          return qb;
        };
      },
    },
  );
  return qb;
}

/** A repository double whose query builders record into `sql`. */
function repo(sql: string[]) {
  return new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop === 'createQueryBuilder' ? () => recordingQb(sql) : async () => undefined,
    },
  ) as any;
}

describe('ACR-006 — in-stock filters read warehouse_stock', () => {
  it('SearchService.search(inStock)', async () => {
    const sql: string[] = [];
    const service = new SearchService(repo(sql), repo(sql), repo(sql), repo(sql), {} as never);
    await service.search({ query: 'rice', inStock: true } as never);
    const stock = sql.filter((s) => s.includes('reserved_stock'));
    expect(stock).toHaveLength(1);
    expect(stock[0]).toContain('FROM warehouse_stock ws');
  });

  it('SearchService.filteredSearch(inStock) — applied at all (it was ignored before T0)', async () => {
    const sql: string[] = [];
    const service = new SearchService(repo(sql), repo(sql), repo(sql), repo(sql), {} as never);
    await service.filteredSearch({ inStock: true });
    expect(sql.some((s) => s.includes('FROM warehouse_stock ws'))).toBe(true);

    const without: string[] = [];
    await new SearchService(repo(without), repo(without), repo(without), repo(without), {} as never).filteredSearch({});
    expect(without.some((s) => s.includes('warehouse_stock'))).toBe(false);
  });

  it('ProductsService variant history check looks at warehouse_stock', async () => {
    const queries: string[] = [];
    const dataSource = { query: jest.fn(async (q: string) => { queries.push(q); return []; }) };
    const service = new ProductsService(
      {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      dataSource as never, {} as never,
    );
    await (service as any).variantHasHistory(5);
    expect(queries).toContain('SELECT 1 FROM warehouse_stock WHERE variant_id = $1 LIMIT 1');
    expect(queries.some((q) => /FROM inventory\b/.test(q))).toBe(false);
  });
});

describe('E6 — GET /categories/:id/products lists ACTIVE products only', () => {
  it('adds the ACTIVE status condition', async () => {
    const sql: string[] = [];
    const service = new CategoriesService(
      {} as never, repo(sql), {} as never, {} as never, {} as never, {} as never,
    );
    await service.getProductsByCategory(5, { page: 1, limit: 10 });
    expect(sql).toContain('product.status = :status');
  });
});
