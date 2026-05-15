import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Product } from '../products/entities/product.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';
import { Category } from '../categories/entities/category.entity';
import { Brand } from '../brands/entities/brand.entity';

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
    private readonly dataSource: DataSource,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // INIT: Create full-text search indexes on startup
  // ═══════════════════════════════════════════════════════════════

  async onModuleInit() {
    try {
      await this.createSearchIndexes();
      this.logger.log('Full-text search indexes initialized');
    } catch (err) {
      this.logger.warn(`Search index creation skipped: ${err.message}`);
    }
  }

  private async createSearchIndexes(): Promise<void> {
    const queries = [
      // Products: GIN index on name + description + keywords
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_products_search') THEN
          CREATE INDEX idx_products_search ON products
          USING GIN (to_tsvector('english', COALESCE(name, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(keywords, '')));
        END IF;
      END $$;`,

      // Product variants: GIN index on name + sku
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_variants_search') THEN
          CREATE INDEX idx_variants_search ON product_variants
          USING GIN (to_tsvector('english', COALESCE(name, '') || ' ' || COALESCE(sku, '')));
        END IF;
      END $$;`,

      // Categories: GIN index on name + description
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_categories_search') THEN
          CREATE INDEX idx_categories_search ON categories
          USING GIN (to_tsvector('english', COALESCE(name, '') || ' ' || COALESCE(description, '')));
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

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_warehouse_stock_variant_wh') THEN
          CREATE INDEX idx_warehouse_stock_variant_wh ON warehouse_stock (variant_id, warehouse_id);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_stock_movements_variant_type') THEN
          CREATE INDEX idx_stock_movements_variant_type ON stock_movements (variant_id, type);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_inventory_batches_variant_status') THEN
          CREATE INDEX idx_inventory_batches_variant_status ON inventory_batches (variant_id, status);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_audit_logs_entity') THEN
          CREATE INDEX idx_audit_logs_entity ON audit_logs (entity_type, entity_id);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_audit_logs_action') THEN
          CREATE INDEX idx_audit_logs_action ON audit_logs (action);
        END IF;
      END $$;`,

      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_purchase_orders_status') THEN
          CREATE INDEX idx_purchase_orders_status ON purchase_orders (status);
        END IF;
      END $$;`,
    ];

    for (const sql of queries) {
      try {
        await this.dataSource.query(sql);
      } catch (err) {
        this.logger.warn(`Index creation warning: ${err.message}`);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // GLOBAL SEARCH — Full-text search (replaces ILIKE)
  // ═══════════════════════════════════════════════════════════════

  async globalSearch(query: string, page = 1, limit = 20) {
    if (!query || query.trim().length === 0) {
      return { products: { data: [], meta: { total: 0, page, limit, totalPages: 0 } }, variants: [], categories: [], filters: { categories: [], brands: [] } };
    }

    const trimmed = query.trim();
    // Build tsquery: "miniket rice" → "miniket & rice" for AND matching
    const tsQuery = trimmed.split(/\s+/).map(w => `${w}:*`).join(' & ');
    const ilikeTerm = `%${trimmed}%`; // Fallback for short queries

    // 1. Product search with full-text ranking
    const productQb = this.productRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoinAndSelect('p.brand', 'brand')
      .leftJoinAndSelect('p.images', 'images')
      .leftJoinAndSelect('p.variants', 'variants')
      .where('p.status = :status', { status: 'ACTIVE' });

    if (trimmed.length >= 3) {
      // Full-text search with ranking
      productQb.andWhere(
        `to_tsvector('english', COALESCE(p.name, '') || ' ' || COALESCE(p.description, '') || ' ' || COALESCE(p.keywords, '')) @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
      productQb.addSelect(
        `ts_rank(to_tsvector('english', COALESCE(p.name, '') || ' ' || COALESCE(p.description, '') || ' ' || COALESCE(p.keywords, '')), to_tsquery('english', :tsQuery))`,
        'search_rank',
      );
      productQb.orderBy('search_rank', 'DESC');
    } else {
      // Short query fallback to ILIKE
      productQb.andWhere('(p.name ILIKE :ilike OR p.sku ILIKE :ilike)', { ilike: ilikeTerm });
      productQb.orderBy('p.average_rating', 'DESC');
    }

    productQb.addOrderBy('p.total_reviews', 'DESC');
    productQb.skip((page - 1) * limit).take(limit);

    const [products, productCount] = await productQb.getManyAndCount();

    // 2. Variant search
    const variantQb = this.variantRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.product', 'product')
      .where('v.is_active = true');

    if (trimmed.length >= 3) {
      variantQb.andWhere(
        `to_tsvector('english', COALESCE(v.name, '') || ' ' || COALESCE(v.sku, '')) @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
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
      categoryQb.andWhere(
        `to_tsvector('english', COALESCE(c.name, '') || ' ' || COALESCE(c.description, '')) @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
    } else {
      categoryQb.andWhere('c.name ILIKE :ilike', { ilike: ilikeTerm });
    }

    const categories = await categoryQb.take(10).getMany();

    // 4. Build filter facets from results
    const categoryFacets = [...new Map(
      products.filter(p => p.category).map(p => [p.category.id, { id: p.category.id, name: p.category.name }]),
    ).values()];

    const brandFacets = [...new Map(
      products.filter(p => p.brand).map(p => [p.brand.id, { id: p.brand.id, name: p.brand.name }]),
    ).values()];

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
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // FILTERED SEARCH — Price range, category, brand, availability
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
      .where('p.status = :status', { status: 'ACTIVE' });

    // Text search
    if (params.query && params.query.trim().length >= 3) {
      const tsQuery = params.query.trim().split(/\s+/).map(w => `${w}:*`).join(' & ');
      qb.andWhere(
        `to_tsvector('english', COALESCE(p.name, '') || ' ' || COALESCE(p.description, '') || ' ' || COALESCE(p.keywords, '')) @@ to_tsquery('english', :tsQuery)`,
        { tsQuery },
      );
    } else if (params.query) {
      qb.andWhere('p.name ILIKE :ilike', { ilike: `%${params.query.trim()}%` });
    }

    // Filters
    if (params.categoryId) {
      qb.andWhere('p.category_id = :cid', { cid: params.categoryId });
    }
    if (params.brandId) {
      qb.andWhere('p.brand_id = :bid', { bid: params.brandId });
    }
    if (params.minPrice !== undefined) {
      qb.andWhere('p.price >= :minPrice', { minPrice: params.minPrice });
    }
    if (params.maxPrice !== undefined) {
      qb.andWhere('p.price <= :maxPrice', { maxPrice: params.maxPrice });
    }

    // Sorting
    switch (params.sortBy) {
      case 'price_asc': qb.orderBy('p.price', 'ASC', 'NULLS LAST'); break;
      case 'price_desc': qb.orderBy('p.price', 'DESC', 'NULLS LAST'); break;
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
}
