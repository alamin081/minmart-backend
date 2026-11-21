import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, DataSource, In, Like } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Category } from './entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { CategoryImage } from './entities/category-image.entity';
import { StorageService } from '../storage/storage.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryProductsQueryDto } from './dto/category-products-query.dto';
import { escapeLike } from '../common/utils/escape-like';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(CategoryImage)
    private readonly categoryImageRepository: Repository<CategoryImage>,
    private readonly storageService: StorageService,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CRUD
  // ═══════════════════════════════════════════════════════════════

  /**
   * Create a category with auto-calculated level and path.
   */
  async create(dto: CreateCategoryDto): Promise<Category> {
    // Auto-generate slug if not provided
    const slug = dto.slug || this.generateSlug(dto.name);

    let parent: Category | null = null;
    let level = 1;
    let path = slug;

    if (dto.parent_id) {
      parent = await this.categoryRepository.findOne({
        where: { id: dto.parent_id },
      });
      if (!parent) {
        throw new NotFoundException(`Parent category with ID ${dto.parent_id} not found`);
      }

      level = (parent.level || 1) + 1;
      path = parent.path ? `${parent.path}/${slug}` : `${parent.slug}/${slug}`;
    }

    // Check sibling-level slug uniqueness
    await this.validateSiblingSlug(slug, dto.parent_id || null, null);

    const category = this.categoryRepository.create({
      name: dto.name,
      slug,
      description: dto.description ?? undefined,
      icon: dto.icon ?? undefined,
      theme_color: dto.theme_color ?? undefined,
      seo_title: dto.seo_title ?? undefined,
      seo_description: dto.seo_description ?? undefined,
      seo_keywords: dto.seo_keywords ?? undefined,
      sort_order: dto.sort_order,
      is_active: dto.is_active,
      is_featured: dto.is_featured,
      show_in_homepage: dto.show_in_homepage,
      show_in_menu: dto.show_in_menu,
      metadata: dto.metadata,
      parent: parent || undefined,
      level,
      path,
    });

    const saved = await this.categoryRepository.save(category);
    const savedCategory = Array.isArray(saved) ? saved[0] : saved;
    this.eventEmitter.emit(CACHE_EVENTS.CATEGORY_CREATED, { categoryId: savedCategory.id });
    this.logger.log(`Category "${dto.name}" created at level ${level}, path: ${path}`);
    return this.findOneById(savedCategory.id);
  }

  /**
   * Update a category. If parent changes, recalculate path/level
   * and cascade to all descendants (inside a transaction).
   */
  async update(id: number, dto: UpdateCategoryDto): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['parent'],
    });
    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    const parentChanging = dto.parent_id !== undefined &&
      dto.parent_id !== (category.parent?.id || null);
    const slugChanging = dto.slug !== undefined && dto.slug !== category.slug;
    const nameChanging = dto.name !== undefined && dto.name !== category.name;

    // Auto-generate slug from new name if name changes and slug isn't explicitly provided
    if (nameChanging && !slugChanging && !dto.slug) {
      dto.slug = this.generateSlug(dto.name!);
    }

    const newSlug = dto.slug || category.slug;
    const newParentId = dto.parent_id !== undefined ? dto.parent_id : (category.parent?.id || null);

    // Validate slug uniqueness among siblings (exclude self)
    if (slugChanging || parentChanging) {
      await this.validateSiblingSlug(newSlug, newParentId, id);
    }

    // If parent or slug changes, need transaction for path cascading
    if (parentChanging || slugChanging) {
      const moved = await this.moveCategory(id, dto, newSlug, newParentId);
      this.eventEmitter.emit(CACHE_EVENTS.CATEGORY_UPDATED, { categoryId: id });
      return moved;
    }

    // Simple update — no path recalculation needed
    Object.assign(category, dto);
    await this.categoryRepository.save(category);

    // Emit deactivation event for promo banner consistency
    if (dto.is_active === false) {
      this.eventEmitter.emit('category.deactivated', { categoryId: id });
    }
    this.eventEmitter.emit(CACHE_EVENTS.CATEGORY_UPDATED, { categoryId: id });

    return this.findOneById(id);
  }

  /**
   * Get all categories flat list
   */
  async findAll(): Promise<Category[]> {
    return this.categoryRepository.find({
      relations: ['children', 'parent'],
      order: { level: 'ASC', sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get full category tree (roots with nested children).
   * Uses QueryBuilder to explicitly select parent_id FK column.
   * Optionally includes product counts per category.
   */
  async getTree(includeProductCount?: boolean): Promise<any[]> {
    const load = async () => {
      // Use QueryBuilder to ensure parent_id FK is available on each entity
      const all = await this.categoryRepository
        .createQueryBuilder('cat')
        .leftJoinAndSelect('cat.images', 'images')
        .where('cat.is_active = :active', { active: true })
        .orderBy('cat.sort_order', 'ASC')
        .addOrderBy('cat.name', 'ASC')
        .getMany();

      // QueryBuilder getMany() exposes FK columns (parent_id) on the raw entity
      const tree = this.buildTree(all);

      if (includeProductCount) {
        const countMap = await this.getProductCountMap();
        this.applyProductCounts(tree, countMap);
      }

      return tree;
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.categoriesTree(Boolean(includeProductCount)),
      CACHE_TTLS.CATEGORIES_TREE,
      load,
    );
  }

  /**
   * Find category by ID with products
   */
  async findOneWithProducts(id: number): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: [
        'products', 'products.images', 'products.inventory',
        'products.variants',
        'children', 'parent', 'images',
      ],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    return category;
  }

  /**
   * Find category by ID (internal use)
   */
  async findOneById(id: number): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['children', 'parent', 'images'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    return category;
  }

  /**
   * Safe delete — prevent if products or children exist
   */
  async remove(id: number, userId?: number): Promise<void> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['products', 'children'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    const hasProducts = category.products && category.products.length > 0;
    const hasChildren = category.children && category.children.length > 0;

    if (hasProducts || hasChildren) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Cannot delete category due to active associations',
        error: 'Bad Request',
        code: 'CATEGORY_DELETE_BLOCKED',
        details: {
          products: (category.products || []).map((p) => ({ id: p.id, name: p.name })),
          children: (category.children || []).map((c) => ({ id: c.id, name: c.name })),
        },
      });
    }

    // Set deleted_by for audit trail
    if (userId) {
      category.deleted_by = userId;
      await this.categoryRepository.save(category);
    }

    // Perform soft remove to populate deleted_at column
    await this.categoryRepository.softRemove(category);

    // Emit both deactivated and deleted events so PromoBanner and other modules update status
    this.eventEmitter.emit('category.deactivated', { categoryId: id });
    this.eventEmitter.emit('category.deleted', { categoryId: id });
  }

  /**
   * Restore a soft-deleted category.
   * NOTE: Linked PromoBanners are NOT reactivated automatically upon category restore.
   * They must be manually inspected and toggled by an administrator to prevent accidental live campaign overlaps.
   */
  async restore(id: number): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      withDeleted: true,
    });
    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    await this.categoryRepository.restore(id);
    this.eventEmitter.emit('category.restored', { categoryId: id });
    return this.findOneById(id);
  }

  /**
   * Get products by category with pagination (existing endpoint — preserved for backward compat)
   */
  async getProductsByCategory(
    categoryId: number,
    options: { page: number; limit: number; search?: string },
  ) {
    const { page, limit, search } = options;

    const query = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.inventory', 'inventory')
      .leftJoinAndSelect('product.variants', 'variants')
      .where('category.id = :categoryId', { categoryId })
      // T0 (audit E6): public route — inactive products are not listed
      .andWhere('product.status = :status', { status: 'ACTIVE' });

    if (search) {
      query.andWhere('product.name ILIKE :search', { search: `%${escapeLike(search)}%` });
    }

    query.skip((page - 1) * limit).take(limit);

    const [data, total] = await query.getManyAndCount();

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // NEW QUERY METHODS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Get featured categories (for homepage display)
   */
  async getFeatured(): Promise<Category[]> {
    return this.categoryRepository.find({
      where: { is_featured: true, is_active: true },
      relations: ['children', 'images'],
      order: { sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get categories by level (1 = root, 2 = sub, etc.)
   */
  async getByLevel(level: number): Promise<Category[]> {
    return this.categoryRepository.find({
      where: { level, is_active: true },
      relations: ['parent', 'children', 'images'],
      order: { sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get breadcrumb chain for a category (from root to this category).
   * Uses the materialized path to efficiently load the chain in a SINGLE query.
   */
  async getBreadcrumbs(identifier: number | string): Promise<Category[]> {
    let category: Category | null;

    if (typeof identifier === 'number') {
      category = await this.categoryRepository.findOne({ where: { id: identifier } });
    } else {
      category = await this.categoryRepository.findOne({ where: { slug: identifier } });
    }

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    if (!category.path) {
      return [category];
    }

    // Build all ancestor paths from the materialized path
    const slugs = category.path.split('/');
    const ancestorPaths = slugs.map((_, i) => slugs.slice(0, i + 1).join('/'));

    // Single query to load ALL ancestors at once (instead of N separate queries)
    const breadcrumbs = await this.categoryRepository
      .createQueryBuilder('c')
      .where('c.path IN (:...paths)', { paths: ancestorPaths })
      .orderBy('c.level', 'ASC')
      .getMany();

    return breadcrumbs;
  }

  /**
   * Find category by slug (public API)
   */
  async findBySlug(slug: string): Promise<Category> {
    // If slug contains '/', treat as full path
    const whereClause = slug.includes('/')
      ? { path: slug }
      : { slug };

    const category = await this.categoryRepository.findOne({
      where: whereClause,
      relations: ['children', 'parent', 'images'],
    });

    if (!category) {
      throw new NotFoundException(`Category "${slug}" not found`);
    }

    return category;
  }

  /**
   * Get categories to show on homepage
   */
  async getHomepageCategories(): Promise<Category[]> {
    return this.categoryRepository.find({
      where: { show_in_homepage: true, is_active: true },
      relations: ['images'],
      order: { sort_order: 'ASC' },
    });
  }

  /**
   * Get categories to show in navigation menu (as tree).
   * Uses QueryBuilder to ensure parent_id is available for tree building.
   */
  async getMenuCategories(): Promise<any[]> {
    const all = await this.categoryRepository
      .createQueryBuilder('cat')
      .leftJoinAndSelect('cat.images', 'images')
      .where('cat.show_in_menu = :show', { show: true })
      .andWhere('cat.is_active = :active', { active: true })
      .orderBy('cat.sort_order', 'ASC')
      .addOrderBy('cat.name', 'ASC')
      .getMany();

    return this.buildTree(all);
  }

  // ═══════════════════════════════════════════════════════════════
  // NEW: DESCENDANT PRODUCTS (Materialized Path)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Find a category by numeric ID or slug string.
   * Used by new endpoints that accept :idOrSlug parameter.
   */
  async findByIdOrSlug(idOrSlug: string): Promise<Category> {
    const isNumeric = /^\d+$/.test(idOrSlug);

    let category: Category | null;
    if (isNumeric) {
      category = await this.categoryRepository.findOne({
        where: { id: Number(idOrSlug) },
        relations: ['images'],
      });
    } else {
      // Try slug first, then path
      category = await this.categoryRepository.findOne({
        where: { slug: idOrSlug },
        relations: ['images'],
      });
      if (!category && idOrSlug.includes('/')) {
        category = await this.categoryRepository.findOne({
          where: { path: idOrSlug },
          relations: ['images'],
        });
      }
    }

    if (!category) {
      throw new NotFoundException(`Category "${idOrSlug}" not found`);
    }

    return category;
  }

  /**
   * GET /categories/:idOrSlug/products
   *
   * Returns paginated products from a category AND all its descendants.
   * Uses materialized path for efficient descendant lookup (no recursive CTE).
   *
   * If subCategoryId is provided, narrows the scope to that subcategory's subtree.
   */
  async getProductsByIdOrSlug(
    idOrSlug: string,
    query: CategoryProductsQueryDto,
  ) {
    const {
      page = 1,
      limit = 20,
      sortBy = 'created_at',
      sortOrder = 'DESC',
      minPrice,
      maxPrice,
      inStock,
      subCategoryId,
    } = query;

    // STEP A — Find the target category
    let targetCategory = await this.findByIdOrSlug(idOrSlug);

    // If subCategoryId is provided, use that subcategory instead
    if (subCategoryId) {
      const subCat = await this.categoryRepository.findOne({
        where: { id: subCategoryId },
      });
      if (!subCat) {
        throw new NotFoundException(`Subcategory with ID ${subCategoryId} not found`);
      }
      targetCategory = subCat;
    }

    // STEP B — Get all descendant category IDs using materialized path
    const targetPath = targetCategory.path || targetCategory.slug;
    const descendantCategories: { id: number }[] = await this.categoryRepository
      .createQueryBuilder('cat')
      .select('cat.id', 'id')
      .where('cat.path = :targetPath', { targetPath })
      .orWhere('cat.path LIKE :descendantPath', { descendantPath: `${targetPath}/%` })
      .getRawMany();

    const categoryIds = descendantCategories.map((c) => Number(c.id));

    if (categoryIds.length === 0) {
      return {
        data: [],
        meta: { total: 0, page, limit, totalPages: 0 },
      };
    }

    // STEP C — Build products query
    const productQuery = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.variants', 'variants')
      .where('product.category_id IN (:...categoryIds)', { categoryIds })
      .andWhere('product.status = :status', { status: 'ACTIVE' })
      .andWhere('product.deleted_at IS NULL');

    // Optional: price range filter (via variant prices)
    if (minPrice !== undefined) {
      productQuery.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.price >= :minPrice)',
        { minPrice },
      );
    }
    if (maxPrice !== undefined) {
      productQuery.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.price <= :maxPrice)',
        { maxPrice },
      );
    }

    // Optional: inStock filter (check warehouse_stock)
    if (inStock === true) {
      productQuery.andWhere((qb) => {
        const subQuery = qb
          .subQuery()
          .select('ws.product_id')
          .from('warehouse_stock', 'ws')
          .where('ws.product_id = product.id')
          .andWhere('(ws.stock - ws.reserved_stock) > 0')
          .getQuery();
        return `EXISTS ${subQuery}`;
      });
    }

    // Sorting
    if (sortBy === 'price') {
      productQuery.addSelect(
        '(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = product.id)',
        'min_variant_price',
      );
      productQuery.orderBy('min_variant_price', sortOrder, 'NULLS LAST');
    } else if (sortBy === 'name') {
      productQuery.orderBy('product.name', sortOrder);
    } else {
      productQuery.orderBy('product.created_at', sortOrder);
    }

    // Pagination
    productQuery.skip((page - 1) * limit).take(limit);

    // STEP D — Execute and return paginated response
    const [data, total] = await productQuery.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // NEW: CATEGORY PAGE BOOTSTRAP (Combined Endpoint)
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /categories/:idOrSlug/page-data
   *
   * Returns everything the frontend category page needs in a single call:
   * - category info
   * - breadcrumb chain
   * - subcategory tree (direct children with product counts)
   * - first page of products
   */
  async getCategoryPageData(idOrSlug: string) {
    // Find the target category
    const category = await this.findByIdOrSlug(idOrSlug);

    // Run breadcrumb, subcategory tree, and products queries in parallel
    const [breadcrumb, products] = await Promise.all([
      this.getBreadcrumbs(category.id),
      this.getProductsByIdOrSlug(String(category.id), {
        page: 1,
        limit: 20,
        sortBy: 'created_at',
        sortOrder: 'DESC',
      }),
    ]);

    // Build subcategory tree for this category's children
    const subcategoryTree = await this.getSubcategoryTree(category);

    return {
      category,
      breadcrumb,
      subcategoryTree,
      products,
    };
  }

  /**
   * Build a subcategory tree for a given parent category.
   * Returns direct children (and their nested children) with product counts.
   */
  private async getSubcategoryTree(parent: Category): Promise<any[]> {
    const targetPath = parent.path || parent.slug;

    // Get all descendants under this category
    const descendants = await this.categoryRepository
      .createQueryBuilder('cat')
      .where('cat.path LIKE :pattern', { pattern: `${targetPath}/%` })
      .andWhere('cat.is_active = :active', { active: true })
      .orderBy('cat.sort_order', 'ASC')
      .addOrderBy('cat.name', 'ASC')
      .getMany();

    if (descendants.length === 0) return [];

    // Build tree from these descendants (they'll be relative to the parent)
    const tree = this.buildTree(descendants, parent.id);

    // Apply product counts
    const countMap = await this.getProductCountMap();
    this.applyProductCounts(tree, countMap);

    return tree;
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Move a category to a new parent or rename its slug.
   * Recalculates path and level, then cascades to ALL descendants.
   * Wrapped in a transaction for atomicity.
   */
  private async moveCategory(
    id: number,
    dto: UpdateCategoryDto,
    newSlug: string,
    newParentId: number | null,
  ): Promise<Category> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const category = await queryRunner.manager.findOne(Category, {
        where: { id },
        relations: ['parent'],
      });
      if (!category) throw new NotFoundException(`Category ${id} not found`);

      // Validate no circular reference
      if (newParentId) {
        await this.validateNoCircularReference(id, newParentId, queryRunner.manager);
      }

      // Calculate new level and path
      let newLevel = 1;
      let newPath = newSlug;

      if (newParentId) {
        const newParent = await queryRunner.manager.findOne(Category, {
          where: { id: newParentId },
        });
        if (!newParent) throw new NotFoundException(`Parent ${newParentId} not found`);

        newLevel = (newParent.level || 1) + 1;
        newPath = newParent.path ? `${newParent.path}/${newSlug}` : `${newParent.slug}/${newSlug}`;
      }

      if (newLevel > 1) {
        const bannerCount = await queryRunner.manager.count('CategoryImage', {
          where: {
            category: { id },
            imageType: In(['cover_banner', 'mobile_banner']),
          },
        });
        if (bannerCount > 0) {
          throw new BadRequestException(
            `Cannot demote category to a subcategory. It has cover/mobile banners. Delete these banners first.`,
          );
        }
      }

      const oldPath = category.path;

      // Apply all DTO updates
      Object.assign(category, dto);
      category.slug = newSlug;
      category.level = newLevel;
      category.path = newPath;
      if (newParentId) {
        category.parent = { id: newParentId } as any;
      } else if (dto.parent_id === null) {
        category.parent = null as any;
      }

      await queryRunner.manager.save(Category, category);

      // Cascade path/level update to ALL descendants
      if (oldPath) {
        await this.cascadePathUpdate(oldPath, newPath, newLevel, queryRunner.manager);
      }

      await queryRunner.commitTransaction();
      this.logger.log(`Category "${category.name}" moved: path ${oldPath} → ${newPath}`);

      return this.findOneById(id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Cascades path and level updates to all descendants.
   * Uses LIKE query on materialized path for efficiency.
   */
  private async cascadePathUpdate(
    oldPath: string,
    newPath: string,
    newParentLevel: number,
    manager: any,
  ): Promise<void> {
    // Find only the affected descendants whose path starts with oldPath/
    const affectedDescendants = await manager.find(Category, {
      where: {
        path: Like(`${oldPath}/%`),
      },
    });

    for (const desc of affectedDescendants) {
      const oldDescPath = desc.path;
      desc.path = oldDescPath.replace(oldPath, newPath);
      // Recalculate level from path
      desc.level = desc.path.split('/').length;
      await manager.save(Category, desc);
    }

    if (affectedDescendants.length > 0) {
      this.logger.log(`Cascaded path update to ${affectedDescendants.length} descendants`);
    }
  }

  /**
   * Validates that setting parentId doesn't create a circular reference.
   * Walks up the parent chain from parentId to root.
   */
  private async validateNoCircularReference(
    categoryId: number,
    parentId: number,
    manager?: any,
  ): Promise<void> {
    const repo = manager ? manager.getRepository(Category) : this.categoryRepository;

    if (categoryId === parentId) {
      throw new BadRequestException('Category cannot be its own parent');
    }

    // Walk up from proposed parent to root
    let current = await repo.findOne({
      where: { id: parentId },
      relations: ['parent'],
    });

    const visited = new Set<number>();
    while (current) {
      if (current.id === categoryId) {
        throw new BadRequestException(
          'Circular reference detected: the proposed parent is a descendant of this category',
        );
      }
      if (visited.has(current.id)) break; // safety: prevent infinite loop
      visited.add(current.id);
      current = current.parent
        ? await repo.findOne({ where: { id: current.parent.id }, relations: ['parent'] })
        : null;
    }
  }

  /**
   * Validates slug uniqueness among siblings (same parent).
   * Excludes the category being updated (if provided).
   */
  private async validateSiblingSlug(
    slug: string,
    parentId: number | null,
    excludeId: number | null,
  ): Promise<void> {
    const qb = this.categoryRepository.createQueryBuilder('c')
      .where('c.slug = :slug', { slug });

    if (parentId) {
      qb.andWhere('c.parent_id = :parentId', { parentId });
    } else {
      qb.andWhere('c.parent_id IS NULL');
    }

    if (excludeId) {
      qb.andWhere('c.id != :excludeId', { excludeId });
    }

    const existing = await qb.getOne();
    if (existing) {
      throw new BadRequestException(
        `Slug "${slug}" already exists at this level. Choose a different slug.`,
      );
    }
  }

  /**
   * Builds a tree structure from a flat list of categories.
   * Used by getTree() and getMenuCategories().
   *
   * FIX: Uses QueryBuilder results where parent_id is exposed as a raw property.
   * Applies Number() conversion on both id and parent_id for type-safe comparison.
   * Handles orphan categories (parent_id exists but parent not in set) gracefully.
   *
   * @param categories - Flat list of categories (from QueryBuilder with parent_id)
   * @param rootParentId - If provided, treats this as the "virtual root" parent.
   *                       Children of this ID become the top-level roots.
   */
  buildTree(categories: Category[], rootParentId?: number): any[] {
    const idMap = new Map<number, any>();
    const pathMap = new Map<string, any>();
    const roots: any[] = [];

    // First pass: create map entries, resolve parent_id via multiple strategies
    for (const cat of categories) {
      // Resolve parent_id: try raw FK → loaded relation → derive from path
      let parentId = (cat as any).parent_id ?? (cat as any).parentId ?? cat.parent?.id ?? null;

      const path = cat.path || cat.slug;

      // If parent_id is still null but path has slashes, derive from path
      if (parentId == null && path && path.includes('/')) {
        // Will be resolved in second pass via pathMap
        parentId = '__FROM_PATH__';
      }

      const node = {
        ...cat,
        parent_id: parentId === '__FROM_PATH__' ? null : parentId, // Temporarily null, fixed in pass 2
        children: [],
      };

      idMap.set(Number(cat.id), node);
      if (path) {
        pathMap.set(path, node);
      }
    }

    // Second pass: build parent-child relationships using path (primary) then parent_id (fallback)
    for (const cat of categories) {
      const node = idMap.get(Number(cat.id));
      if (!node) continue;

      const path = cat.path || cat.slug;
      let resolved = false;

      // Strategy 1: Use materialized path to find parent
      if (path && path.includes('/')) {
        const parentPath = path.substring(0, path.lastIndexOf('/'));
        const parentNode = pathMap.get(parentPath);
        if (parentNode) {
          node.parent_id = parentNode.id; // Set explicit parent_id for frontend

          if (rootParentId !== undefined && Number(parentNode.id) === Number(rootParentId)) {
            roots.push(node);
          } else {
            parentNode.children.push(node);
          }
          resolved = true;
        }
      }

      // Strategy 2: Fall back to parent_id if path didn't resolve
      if (!resolved) {
        const parentId = (cat as any).parent_id ?? (cat as any).parentId ?? cat.parent?.id ?? null;

        if (parentId != null) {
          const numParentId = Number(parentId);
          node.parent_id = numParentId;

          if (rootParentId !== undefined && numParentId === Number(rootParentId)) {
            roots.push(node);
          } else if (idMap.has(numParentId)) {
            idMap.get(numParentId)!.children.push(node);
          } else {
            // Orphan: parent not in the set → push to root
            roots.push(node);
          }
        } else {
          // No parent → this is a root category
          node.parent_id = null;
          if (rootParentId === undefined) {
            roots.push(node);
          }
        }
      }
    }

    // Sort children at each level by sort_order, then name
    this.sortTreeNodes(roots);

    return roots;
  }

  /**
   * Recursively sorts tree nodes by sort_order, then name.
   */
  private sortTreeNodes(nodes: any[]): void {
    nodes.sort((a, b) => {
      const orderDiff = (a.sort_order || 0) - (b.sort_order || 0);
      if (orderDiff !== 0) return orderDiff;
      return (a.name || '').localeCompare(b.name || '');
    });
    for (const node of nodes) {
      if (node.children && node.children.length > 0) {
        this.sortTreeNodes(node.children);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // PRODUCT COUNT HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Returns a map of categoryId → direct product count.
   * Single aggregation query — no N+1 problem.
   */
  private async getProductCountMap(): Promise<Map<number, number>> {
    const rows: { category_id: number; count: string }[] = await this.productRepository
      .createQueryBuilder('product')
      .select('product.category_id', 'category_id')
      .addSelect('COUNT(*)', 'count')
      .where('product.status = :status', { status: 'ACTIVE' })
      .andWhere('product.deleted_at IS NULL')
      .groupBy('product.category_id')
      .getRawMany();

    const map = new Map<number, number>();
    for (const row of rows) {
      if (row.category_id != null) {
        map.set(Number(row.category_id), Number(row.count));
      }
    }
    return map;
  }

  /**
   * Post-order traversal: applies product counts to each node in the tree.
   * Each node's productCount = its own direct count + sum of all children's productCount.
   */
  applyProductCounts(
    nodes: any[],
    countMap: Map<number, number>,
  ): void {
    for (const node of nodes) {
      // Recurse into children first (post-order)
      if (node.children && node.children.length > 0) {
        this.applyProductCounts(node.children, countMap);
      }

      // Own direct count
      const directCount = countMap.get(Number(node.id)) || 0;

      // Sum of children's productCount
      const childrenCount = (node.children || []).reduce(
        (sum: number, child: any) => sum + (child.productCount || 0),
        0,
      );

      node.productCount = directCount + childrenCount;
    }
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  /**
   * Uploads category image for a specific slot type.
   * Handles level conditional validation and transaction-safe upsert flow.
   */
  async uploadCategoryImage(
    categoryId: number,
    imageType: string,
    file: Express.Multer.File,
  ): Promise<CategoryImage> {
    // 1. Fetch category and check level constraints
    const category = await this.categoryRepository.findOne({
      where: { id: categoryId },
    });
    if (!category) {
      throw new NotFoundException(`Category with ID ${categoryId} not found`);
    }

    const level = category.level || 1;
    if (level > 1 && (imageType === 'cover_banner' || imageType === 'mobile_banner')) {
      throw new BadRequestException(
        `Subcategories (level > 1) only support 'icon' and 'thumbnail' types.`,
      );
    }

    // 2. Upload image via StorageService (outside transaction)
    const mediaAsset = await this.storageService.upload(file.buffer, {
      ownerType: 'category',
      ownerId: categoryId,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
    });

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let oldMediaAssetId: number | null = null;
    let savedImage: CategoryImage;

    try {
      // 3. Find if an image of this type already exists
      const existing = await queryRunner.manager.findOne(CategoryImage, {
        where: {
          category: { id: categoryId },
          imageType,
        },
      });

      if (existing) {
        oldMediaAssetId = existing.mediaAssetId;
        await queryRunner.manager.remove(CategoryImage, existing);
      }

      // 4. Create and save new CategoryImage record
      const newImage = queryRunner.manager.create(CategoryImage, {
        category,
        imageType,
        mediaAssetId: mediaAsset.id,
        imageUrl: mediaAsset.url,
        mimeType: mediaAsset.mime_type,
        fileSize: mediaAsset.size,
      });

      savedImage = await queryRunner.manager.save(CategoryImage, newImage);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // 5. Cleanup old MediaAsset after successful commit
    if (oldMediaAssetId) {
      try {
        await this.storageService.delete(oldMediaAssetId);
      } catch (err) {
        this.logger.warn(`Failed to delete old MediaAsset #${oldMediaAssetId}: ${err.message}`);
      }
    }

    return savedImage;
  }

  /**
   * Fetch category image record for redirect to storage URL.
   */
  async getRawImage(categoryId: number, imageId: number): Promise<CategoryImage> {
    const image = await this.categoryImageRepository.findOne({
      where: { id: imageId, category: { id: categoryId } },
    });
    if (!image) {
      throw new NotFoundException('Image not found');
    }
    return image;
  }

  /**
   * Delete a category image slot completely.
   */
  async deleteCategoryImage(categoryId: number, imageType: string): Promise<void> {
    const existing = await this.categoryImageRepository.findOne({
      where: {
        category: { id: categoryId },
        imageType,
      },
    });

    if (existing) {
      if (existing.mediaAssetId) {
        try {
          await this.storageService.delete(existing.mediaAssetId);
        } catch (err) {
          this.logger.warn(`Failed to delete MediaAsset #${existing.mediaAssetId}: ${err.message}`);
        }
      }
      await this.categoryImageRepository.remove(existing);
    }
  }
}
