/**
 * ACR-022 / T-SEC-022 — public search must not show deleted or inactive
 * products, and user text is literal inside LIKE / ILIKE.
 *
 * The SQL itself (pg_trgm, soft delete, LIKE escapes) is exercised against
 * real PostgreSQL in test/integration/search-visibility.int-spec.ts.
 */

// CategoriesService imports StorageService, whose module pulls the ESM-only
// `uuid` build; it is unused here.
jest.mock('../../storage/storage.service', () => ({
  StorageService: class StorageService {},
}));

import { CategoriesService } from '../../categories/categories.service';
import { ProductsService } from '../../products/products.service';
import { SearchService } from '../../search/search.service';
import { escapeLike } from '../utils/escape-like';

interface Recorded {
  sql: string[];
  params: Record<string, unknown>[];
  joins: string[];
}

/** A query-builder double that records SQL fragments, parameter objects and join methods. */
function recordingQb(rec: Recorded) {
  const qb: any = new Proxy(
    {},
    {
      get: (_t, prop: string) => {
        if (prop === 'then') return undefined;
        if (prop === 'getManyAndCount') return async () => [[], 0];
        if (prop === 'getMany' || prop === 'getRawMany') return async () => [];
        if (prop === 'getRawOne' || prop === 'getOne') return async () => null;
        return (...args: unknown[]) => {
          if (/join/i.test(prop)) rec.joins.push(`${prop}(${String(args[0])})`);
          for (const a of args) {
            if (typeof a === 'string') rec.sql.push(a);
            else if (a && typeof a === 'object')
              rec.params.push(a as Record<string, unknown>);
          }
          return qb;
        };
      },
    },
  );
  return qb;
}

function repo(rec: Recorded) {
  return new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop === 'createQueryBuilder'
          ? () => recordingQb(rec)
          : async () => undefined,
    },
  ) as any;
}

const fresh = (): Recorded => ({ sql: [], params: [], joins: [] });
const values = (rec: Recorded) => rec.params.flatMap((p) => Object.values(p));

describe('escapeLike', () => {
  it('escapes %, _ and \\ and leaves everything else', () => {
    expect(escapeLike('%')).toBe('\\%');
    expect(escapeLike('FRESH_MILK')).toBe('FRESH\\_MILK');
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('50% off_now')).toBe('50\\% off\\_now');
    expect(escapeLike('চাল rice')).toBe('চাল rice');
  });
});

describe('SearchService (ACR-022)', () => {
  it('getSuggestions: the trigram SQL excludes soft-deleted and non-ACTIVE products', async () => {
    const queries: string[] = [];
    const dataSource = {
      query: jest.fn(
        async (q: string) => (queries.push(q), [{ name: 'Basmati Rice' }]),
      ),
    };
    const service = new SearchService(
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      dataSource as never,
    );
    await expect(service.getSuggestions('rice')).resolves.toEqual([
      'Basmati Rice',
    ]);
    expect(queries[0]).toMatch(/status = 'ACTIVE'/);
    expect(queries[0]).toMatch(/deleted_at IS NULL/);
  });

  it('getSuggestions fallback: the prefix is escaped', async () => {
    const rec = fresh();
    const dataSource = { query: jest.fn(async () => []) };
    const service = new SearchService(
      repo(rec),
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      dataSource as never,
    );
    await service.getSuggestions('%_x');
    expect(values(rec)).toContain('\\%\\_x%');
  });

  it('facet queries (raw SQL) all check p.deleted_at', async () => {
    const queries: string[] = [];
    const dataSource = {
      query: jest.fn(async (q: string) => (queries.push(q), [])),
    };
    const service = new SearchService(
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      dataSource as never,
    );
    await service.search({ query: 'rice' });
    const facets = queries.filter((q) => q.includes('search_vector @@'));
    expect(facets).toHaveLength(4);
    for (const q of facets) expect(q).toMatch(/p\.deleted_at IS NULL/);
  });

  it('search: the 1-character fallback is escaped', async () => {
    const rec = fresh();
    const service = new SearchService(
      repo(rec),
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      { query: async () => [] } as never,
    );
    await service.search({ query: '%' });
    expect(values(rec)).toContain('%\\%%');
  });

  it('globalSearch: variants only of ACTIVE, not-deleted products (inner join); ILIKE escaped', async () => {
    const products = fresh();
    const variants = fresh();
    const categories = fresh();
    const service = new SearchService(
      repo(products),
      repo(variants),
      repo(categories),
      repo(fresh()),
      {
        query: async () => [],
      } as never,
    );
    await service.globalSearch('_a');
    expect(variants.joins).toContain('innerJoinAndSelect(v.product)');
    expect(variants.params).toContainEqual({ productStatus: 'ACTIVE' });
    expect(values(variants)).toContain('%\\_a%');
    expect(values(categories)).toContain('%\\_a%');
  });

  it('filteredSearch: the short-query ILIKE is escaped', async () => {
    const rec = fresh();
    const service = new SearchService(
      repo(rec),
      repo(fresh()),
      repo(fresh()),
      repo(fresh()),
      {} as never,
    );
    await service.filteredSearch({ query: '%' });
    expect(values(rec)).toContain('%\\%%');
  });
});

describe('/products?search= and category search escape LIKE wildcards', () => {
  it('ProductsService.findAll', async () => {
    const rec = fresh();
    const service = new ProductsService(
      repo(rec),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await service.findAll({ search: '%' } as never).catch(() => undefined);
    expect(values(rec)).toContain('%\\%%');
    expect(values(rec)).not.toContain('%%%');
  });

  it('ProductsService.findAll keeps ordinary words as they are (rice, rasmal)', async () => {
    for (const word of ['rice', 'rasmal']) {
      const rec = fresh();
      const service = new ProductsService(
        repo(rec),
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await service.findAll({ search: word } as never).catch(() => undefined);
      expect(values(rec)).toContain(`%${word}%`);
    }
  });

  it('CategoriesService.getProductsByCategory', async () => {
    const rec = fresh();
    const service = Object.create(
      CategoriesService.prototype,
    ) as CategoriesService;
    (service as any).productRepository = repo(rec);
    await service
      .getProductsByCategory(1, { page: 1, limit: 20, search: '50%_' })
      .catch(() => undefined);
    expect(values(rec)).toContain('%50\\%\\_%');
  });
});
