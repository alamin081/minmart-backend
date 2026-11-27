import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Product } from '../products/entities/product.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';
import { Category } from '../categories/entities/category.entity';
import { SearchLog } from './entities/search-log.entity';
import { escapeLike } from '../common/utils/escape-like';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { QueuesService } from '../queues/queues.service';

export interface SearchOptions {
  query: string;
  categoryId?: number;
  brandId?: number;
  tags?: string[];
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  minRating?: number;
  page?: number;
  limit?: number;
  sort?: 'relevance' | 'price_asc' | 'price_desc' | 'rating' | 'newest';
  userId?: number;
}

@Injectable()
export class SearchService implements OnModuleInit {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(ProductVariant)
    private readonly variantRepo: Repository<ProductVariant>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
    @InjectRepository(SearchLog)
    private readonly searchLogRepo: Repository<SearchLog>,
    private readonly dataSource: DataSource,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly queuesService?: QueuesService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // INIT: Ensure tsvector trigger and indexes exist
  // ═══════════════════════════════════════════════════════════════

  async onModuleInit() {
    try {
      await this.ensureSearchInfrastructure();
      this.logger.log('Full-text search infrastructure verified');
    } catch (err) {
      this.logger.warn(`Search infrastructure check: ${err.message}`);
    }
  }

  private async ensureSearchInfrastructure(): Promise<void> {
    const queries = [
      // Ensure search_vector column exists
      `DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'products' AND column_name = 'search_vector'
        ) THEN
          ALTER TABLE products ADD COLUMN search_vector tsvector;
        END IF;
      END $$;`,

      // GIN index on search_vector (the primary search index)
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_products_search_vector') THEN
          CREATE INDEX idx_products_search_vector ON products USING GIN(search_vector);
        END IF;
      END $$;`,

      // Trigram extension for fuzzy/similarity search
      `CREATE EXTENSION IF NOT EXISTS pg_trgm;`,

      // Trigram index on name for autocomplete
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_products_name_trgm') THEN
          CREATE INDEX idx_products_name_trgm ON products USING GIN(name gin_trgm_ops);
        END IF;
      END $$;`,

      // Performance indexes
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_products_status_featured') THEN
          CREATE INDEX idx_products_status_featured ON products (status, is_featured);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_variants_product_active') THEN
          CREATE INDEX idx_variants_product_active ON product_variants (product_id, is_active);
        END IF;
      END $$;`,

      // Search logs indexes
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_search_logs_normalized') THEN
          CREATE INDEX idx_search_logs_normalized ON search_logs (normalized_query);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_search_logs_created') THEN
          CREATE INDEX idx_search_logs_created ON search_logs (created_at);
        END IF;
      END $$;`,
    ];

    for (const sql of queries) {
      try {
        await this.dataSource.query(sql);
      } catch (err) {
        this.logger.warn(`Index/extension: ${err.message}`);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // MAIN SEARCH — Full-text with stored search_vector
  // ═══════════════════════════════════════════════════════════════

  async search(options: SearchOptions) {
    const startTime = Date.now();
    const {
      query,
      categoryId,
      brandId,
      tags,
      minPrice,
      maxPrice,
      inStock,
      minRating,
      page = 1,
      limit: rawLimit = 20,
      sort = 'relevance',
      userId,
    } = options;

    const limit = Math.min(rawLimit, 100);

    if (!query || query.trim().length === 0) {
      return this.emptyResult(page, limit);
    }

    const trimmed = query.trim();
    const tsQuery = this.prepareSearchQuery(trimmed);

    const qb = this.productRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoinAndSelect('p.brand', 'brand')
      .leftJoinAndSelect('p.images', 'images')
      .leftJoinAndSelect('p.variants', 'variants')
      .leftJoinAndSelect('p.tags', 'tags')
      .where('p.status = :status', { status: 'ACTIVE' });

    // Full-text search using stored search_vector (fast, uses GIN index)
    if (trimmed.length >= 2) {
      qb.andWhere(
        `p.search_vector @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
      // Add relevance score to results
      qb.addSelect(
        `ts_rank_cd(p.search_vector, to_tsquery('english', :tsQuery), 32)`,
        'relevance_score',
      );
    } else {
      // Single character fallback to ILIKE
      qb.andWhere('p.name ILIKE :ilike', { ilike: `%${escapeLike(trimmed)}%` });
    }

    // ─── Filters ──────────────────────────────────────────────

    if (categoryId) {
      qb.andWhere('p.category_id = :categoryId', { categoryId });
    }

    if (brandId) {
      qb.andWhere('p.brand_id = :brandId', { brandId });
    }

    if (tags && tags.length > 0) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id = p.id AND pt.tag IN (:...searchTags))',
        { searchTags: tags },
      );
    }

    if (minPrice !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.price >= :minPrice)',
        { minPrice },
      );
    }
    if (maxPrice !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.price <= :maxPrice)',
        { maxPrice },
      );
    }

    // T0 (ACR-006): stock lives in warehouse_stock; the legacy `inventory` table is empty
    if (inStock) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM warehouse_stock ws WHERE ws.product_id = p.id AND ws.stock - ws.reserved_stock > 0)',
      );
    }

    if (minRating !== undefined) {
      qb.andWhere('p.average_rating >= :minRating', { minRating });
    }

    // ─── Sorting ──────────────────────────────────────────────

    switch (sort) {
      case 'price_asc':
        qb.addSelect('(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id)', 'min_price_sort');
        qb.orderBy('min_price_sort', 'ASC', 'NULLS LAST');
        break;
      case 'price_desc':
        qb.addSelect('(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id)', 'min_price_sort');
        qb.orderBy('min_price_sort', 'DESC', 'NULLS LAST');
        break;
      case 'newest':
        qb.orderBy('p.created_at', 'DESC');
        break;
      case 'rating':
        qb.orderBy('p.average_rating', 'DESC')
          .addOrderBy('p.total_reviews', 'DESC');
        break;
      case 'relevance':
      default:
        if (trimmed.length >= 2) {
          qb.orderBy('relevance_score', 'DESC');
        }
        qb.addOrderBy('p.average_rating', 'DESC')
          .addOrderBy('p.total_reviews', 'DESC');
        break;
    }

    // ─── Pagination ───────────────────────────────────────────

    qb.skip((page - 1) * limit).take(limit);

    const [products, total] = await qb.getManyAndCount();

    // ─── Build facets from full result set ─────────────────────

    const facets = await this.buildFacets(trimmed, tsQuery, options);

    const executionTime = Date.now() - startTime;

    // ─── Log search asynchronously ────────────────────────────

    this.logSearch(trimmed, total, userId, options, executionTime).catch(() => {});

    return {
      results: products.map((p) => ({
        ...p,
        tags: p.tags?.map((t) => t.tag) || [],
      })),
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
      filters: facets,
      meta: {
        query: trimmed,
        execution_time_ms: executionTime,
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // GLOBAL SEARCH — Full-text search (backward compatible)
  // ═══════════════════════════════════════════════════════════════

  async globalSearch(query: string, page = 1, limit = 20) {
    if (!query || query.trim().length === 0) {
      return { products: { data: [], meta: { total: 0, page, limit, totalPages: 0 } }, variants: [], categories: [], filters: { categories: [], brands: [] } };
    }

    const trimmed = query.trim();
    const tsQuery = this.prepareSearchQuery(trimmed);
    const ilikeTerm = `%${escapeLike(trimmed)}%`;

    // 1. Product search using stored search_vector
    const productQb = this.productRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoinAndSelect('p.brand', 'brand')
      .leftJoinAndSelect('p.images', 'images')
      .leftJoinAndSelect('p.variants', 'variants')
      .leftJoinAndSelect('p.tags', 'tags')
      .where('p.status = :status', { status: 'ACTIVE' });

    if (trimmed.length >= 2) {
      productQb.andWhere(
        `p.search_vector @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
      productQb.addSelect(
        `ts_rank_cd(p.search_vector, to_tsquery('english', :tsQuery), 32)`,
        'search_rank',
      );
      productQb.orderBy('search_rank', 'DESC');
    } else {
      productQb.andWhere('(p.name ILIKE :ilike)', { ilike: ilikeTerm });
      productQb.orderBy('p.average_rating', 'DESC');
    }

    productQb.addOrderBy('p.total_reviews', 'DESC');
    productQb.skip((page - 1) * limit).take(limit);

    const [products, productCount] = await productQb.getManyAndCount();

    // 2. Variant search — only variants of listed products (ACR-022: the
    // inner join drops soft-deleted products; non-ACTIVE ones are filtered)
    const variantQb = this.variantRepo
      .createQueryBuilder('v')
      .innerJoinAndSelect('v.product', 'product')
      .where('v.is_active = true')
      .andWhere('product.status = :productStatus', { productStatus: 'ACTIVE' });

    if (trimmed.length >= 3) {
      const variantTs = trimmed.split(/\s+/).map(w => `${w}:*`).join(' & ');
      variantQb.andWhere(
        `to_tsvector('english', COALESCE(v.name, '') || ' ' || COALESCE(v.sku, '')) @@ to_tsquery('english', :tsQuery)`,
        { tsQuery: variantTs },
      );
    } else {
      variantQb.andWhere('(v.name ILIKE :ilike OR v.sku ILIKE :ilike)', { ilike: ilikeTerm });
    }

    const variants = await variantQb.take(20).getMany();

    // 3. Category search
    const categoryQb = this.categoryRepo
      .createQueryBuilder('c')
      .where('c.is_active = true');

    if (trimmed.length >= 3) {
      const catTs = trimmed.split(/\s+/).map(w => `${w}:*`).join(' & ');
      categoryQb.andWhere(
        `to_tsvector('english', COALESCE(c.name, '') || ' ' || COALESCE(c.description, '')) @@ to_tsquery('english', :catTs)`,
        { catTs },
      );
    } else {
      categoryQb.andWhere('c.name ILIKE :ilike', { ilike: ilikeTerm });
    }

    const categories = await categoryQb.take(10).getMany();

    // 4. Build filter facets
    const categoryFacets = [...new Map(
      products.filter(p => p.category).map(p => [p.category.id, { id: p.category.id, name: p.category.name }]),
    ).values()];

    const brandFacets = [...new Map(
      products.filter(p => p.brand).map(p => [p.brand.id, { id: p.brand.id, name: p.brand.name }]),
    ).values()];

    const tagFacets = [...new Set(
      products.flatMap(p => (p.tags || []).map(t => t.tag)),
    )];

    // Log search
    this.logSearch(trimmed, productCount).catch(() => {});

    return {
      products: {
        data: products,
        meta: {
          total: productCount,
          page,
          limit,
          totalPages: Math.ceil(productCount / limit),
        },
      },
      variants,
      categories,
      filters: {
        categories: categoryFacets,
        brands: brandFacets,
        tags: tagFacets,
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // FILTERED SEARCH (backward compatible)
  // ═══════════════════════════════════════════════════════════════

  async filteredSearch(params: {
    query?: string;
    categoryId?: number;
    brandId?: number;
    minPrice?: number;
    maxPrice?: number;
    inStock?: boolean;
    page?: number;
    limit?: number;
    sortBy?: 'price_asc' | 'price_desc' | 'rating' | 'newest';
  }) {
    const page = params.page || 1;
    const limit = Math.min(params.limit || 20, 100);

    const qb = this.productRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoinAndSelect('p.brand', 'brand')
      .leftJoinAndSelect('p.images', 'images')
      .leftJoinAndSelect('p.variants', 'variants')
      .leftJoinAndSelect('p.tags', 'tags')
      .where('p.status = :status', { status: 'ACTIVE' });

    // Text search using stored search_vector
    if (params.query && params.query.trim().length >= 2) {
      const tsQuery = this.prepareSearchQuery(params.query.trim());
      qb.andWhere(
        `p.search_vector @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
    } else if (params.query) {
      qb.andWhere('p.name ILIKE :ilike', { ilike: `%${escapeLike(params.query.trim())}%` });
    }

    // Filters
    if (params.categoryId) {
      qb.andWhere('p.category_id = :cid', { cid: params.categoryId });
    }
    if (params.brandId) {
      qb.andWhere('p.brand_id = :bid', { bid: params.brandId });
    }
    if (params.minPrice !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.price >= :minPrice)',
        { minPrice: params.minPrice },
      );
    }
    if (params.maxPrice !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.price <= :maxPrice)',
        { maxPrice: params.maxPrice },
      );
    }
    // T0 (ACR-006): the parameter was accepted but never applied
    if (params.inStock) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM warehouse_stock ws WHERE ws.product_id = p.id AND ws.stock - ws.reserved_stock > 0)',
      );
    }

    // Sorting
    switch (params.sortBy) {
      case 'price_asc':
        qb.addSelect('(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id)', 'min_price_sort');
        qb.orderBy('min_price_sort', 'ASC', 'NULLS LAST'); break;
      case 'price_desc':
        qb.addSelect('(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id)', 'min_price_sort');
        qb.orderBy('min_price_sort', 'DESC', 'NULLS LAST'); break;
      case 'newest': qb.orderBy('p.created_at', 'DESC'); break;
      case 'rating':
      default: qb.orderBy('p.average_rating', 'DESC').addOrderBy('p.total_reviews', 'DESC'); break;
    }

    qb.skip((page - 1) * limit).take(limit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // AUTOCOMPLETE / SUGGESTIONS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Returns top suggestions using trigram similarity.
   * GET /search/suggestions?q=tom → ["Tomato", "Tom Yum Paste"]
   */
  async getSuggestions(query: string, limit = 10): Promise<string[]> {
    if (!query || query.trim().length < 2) return [];

    const trimmed = query.trim().toLowerCase();

    const load = async (): Promise<string[]> => {
      try {
        // Try trigram similarity first (needs pg_trgm extension). Raw SQL skips
        // TypeORM's soft-delete filter, so deleted_at is checked here (ACR-022).
        const results = await this.dataSource.query(
          `SELECT DISTINCT name, similarity(LOWER(name), $1) AS sim
           FROM products
           WHERE status = 'ACTIVE'
             AND deleted_at IS NULL
             AND similarity(LOWER(name), $1) > 0.1
           ORDER BY sim DESC
           LIMIT $2`,
          [trimmed, limit],
        );

        if (results.length > 0) {
          return results.map((r: any) => r.name);
        }
      } catch {
        // pg_trgm not available, fall back to prefix match
      }

      // Fallback: prefix match with ILIKE
      const results = await this.productRepo
        .createQueryBuilder('p')
        .select('DISTINCT p.name', 'name')
        .where('p.status = :status', { status: 'ACTIVE' })
        .andWhere('p.name ILIKE :prefix', { prefix: `${escapeLike(trimmed)}%` })
        .limit(limit)
        .getRawMany();

      return results.map((r: any) => r.name);
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.searchSuggestions(trimmed, limit),
      CACHE_TTLS.SEARCH_SUGGESTIONS,
      load,
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // SEARCH ANALYTICS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Get popular searches (top N queries by frequency)
   */
  async getPopularSearches(limit = 10, days = 30): Promise<any[]> {
    const load = () => {
      const since = new Date();
      since.setDate(since.getDate() - days);

      return this.searchLogRepo
        .createQueryBuilder('sl')
        .select('sl.normalized_query', 'query')
        .addSelect('COUNT(*)::int', 'count')
        .addSelect('AVG(sl.result_count)::int', 'avg_results')
        .where('sl.created_at >= :since', { since })
        .andWhere('sl.result_count > 0')
        .groupBy('sl.normalized_query')
        .orderBy('count', 'DESC')
        .limit(limit)
        .getRawMany();
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.searchPopular(limit, days),
      CACHE_TTLS.SEARCH_POPULAR,
      load,
    );
  }

  /**
   * Get zero-result searches (queries that returned nothing)
   */
  async getZeroResultSearches(limit = 20, days = 30): Promise<any[]> {
    const since = new Date();
    since.setDate(since.getDate() - days);

    return this.searchLogRepo
      .createQueryBuilder('sl')
      .select('sl.normalized_query', 'query')
      .addSelect('COUNT(*)::int', 'count')
      .where('sl.created_at >= :since', { since })
      .andWhere('sl.result_count = 0')
      .groupBy('sl.normalized_query')
      .orderBy('count', 'DESC')
      .limit(limit)
      .getRawMany();
  }

  /**
   * Track click on a search result
   */
  async trackClick(logId: number, productId: number): Promise<void> {
    await this.searchLogRepo.update(logId, { clicked_product_id: productId });
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Converts user query to tsquery format.
   * "fresh tomato" → "fresh:* & tomato:*"
   * Prefix matching (:*) enables partial word matching.
   */
  private prepareSearchQuery(query: string): string {
    return query
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => {
        // Escape special tsquery characters
        const escaped = word.replace(/[!&|():*]/g, '');
        return escaped ? `${escaped}:*` : '';
      })
      .filter(Boolean)
      .join(' & ');
  }

  /**
   * Build filter facets for the search results.
   */
  private async buildFacets(
    query: string,
    tsQuery: string,
    options: SearchOptions,
  ): Promise<any> {
    try {
      // Raw SQL skips TypeORM's soft-delete filter: every facet query checks
      // p.deleted_at itself (ACR-022), like the product list does.
      // Get available categories in results
      const categories = await this.dataSource.query(
        `SELECT DISTINCT c.id, c.name, COUNT(p.id)::int as count
         FROM products p
         JOIN categories c ON p.category_id = c.id
         WHERE p.status = 'ACTIVE'
           AND p.deleted_at IS NULL
           AND p.search_vector @@ to_tsquery('english', $1)
         GROUP BY c.id, c.name
         ORDER BY count DESC
         LIMIT 20`,
        [tsQuery],
      );

      // Get available brands
      const brands = await this.dataSource.query(
        `SELECT DISTINCT b.id, b.name, COUNT(p.id)::int as count
         FROM products p
         JOIN brands b ON p.brand_id = b.id
         WHERE p.status = 'ACTIVE'
           AND p.deleted_at IS NULL
           AND p.search_vector @@ to_tsquery('english', $1)
         GROUP BY b.id, b.name
         ORDER BY count DESC
         LIMIT 20`,
        [tsQuery],
      );

      // Get available tags
      const tagResults = await this.dataSource.query(
        `SELECT pt.tag, COUNT(DISTINCT pt.product_id)::int as count
         FROM product_tags pt
         JOIN products p ON pt.product_id = p.id
         WHERE p.status = 'ACTIVE'
           AND p.deleted_at IS NULL
           AND p.search_vector @@ to_tsquery('english', $1)
         GROUP BY pt.tag
         ORDER BY count DESC`,
        [tsQuery],
      );

      // Get price range
      const priceRange = await this.dataSource.query(
        `SELECT MIN(pv.price)::numeric as min, MAX(pv.price)::numeric as max
         FROM products p
         JOIN product_variants pv ON pv.product_id = p.id
         WHERE p.status = 'ACTIVE'
           AND p.deleted_at IS NULL
           AND p.search_vector @@ to_tsquery('english', $1)`,
        [tsQuery],
      );

      return {
        categories,
        brands,
        tags: tagResults,
        priceRange: priceRange[0] || { min: 0, max: 0 },
      };
    } catch {
      return { categories: [], brands: [], tags: [], priceRange: { min: 0, max: 0 } };
    }
  }

  /**
   * Log search query asynchronously (fire-and-forget)
   */
  private async logSearch(
    query: string,
    resultCount: number,
    userId?: number,
    filters?: any,
    executionTime?: number,
  ): Promise<void> {
    try {
      const normalizedFilters = filters
        ? {
            categoryId: filters.categoryId,
            brandId: filters.brandId,
            tags: filters.tags,
            minPrice: filters.minPrice,
            maxPrice: filters.maxPrice,
          }
        : undefined;

      if (this.queuesService?.enabled) {
        const queued = await this.queuesService.enqueueSearchLog({
          query,
          normalizedQuery: query.toLowerCase().trim(),
          resultCount,
          userId: userId || undefined,
          filters: normalizedFilters,
          executionTimeMs: executionTime || 0,
        });
        if (queued) return;
      }

      const log = new SearchLog();
      log.query = query;
      log.normalized_query = query.toLowerCase().trim();
      log.result_count = resultCount;
      log.user_id = userId || undefined;
      log.filters = normalizedFilters;
      log.execution_time_ms = executionTime || 0;
      await this.searchLogRepo.save(log);
    } catch (err) {
      this.logger.warn(`Failed to log search: ${err.message}`);
    }
  }

  private emptyResult(page: number, limit: number) {
    return {
      results: [],
      pagination: { total: 0, page, limit, pages: 0 },
      filters: { categories: [], brands: [], tags: [], priceRange: { min: 0, max: 0 } },
      meta: { query: '', execution_time_ms: 0 },
    };
  }
}
