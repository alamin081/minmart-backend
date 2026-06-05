import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, DataSource } from 'typeorm';
import { Category } from './entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly dataSource: DataSource,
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
      ...dto,
      slug,
      parent: parent || undefined,
      level,
      path,
    });

    const saved = await this.categoryRepository.save(category);
    this.logger.log(`Category "${dto.name}" created at level ${level}, path: ${path}`);
    return this.findOneById(saved.id);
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
      return this.moveCategory(id, dto, newSlug, newParentId);
    }

    // Simple update — no path recalculation needed
    Object.assign(category, dto);
    await this.categoryRepository.save(category);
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
   * Loads all levels dynamically using recursive relation loading.
   */
  async getTree(): Promise<any[]> {
    // Load all categories in one query, then build tree in memory
    const all = await this.categoryRepository.find({
      where: { is_active: true },
      order: { sort_order: 'ASC', name: 'ASC' },
    });

    return this.buildTree(all);
  }

  /**
   * Find category by ID with products
   */
  async findOneWithProducts(id: number): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: [
        'products', 'products.images', 'products.inventory',
        'products.variants', 'products.defaultVariant',
        'children', 'parent',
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
      relations: ['children', 'parent'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    return category;
  }

  /**
   * Safe delete — prevent if products or children exist
   */
  async remove(id: number): Promise<void> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['products', 'children'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    if (category.products && category.products.length > 0) {
      throw new BadRequestException(
        `Cannot delete category: ${category.products.length} products are assigned to it`,
      );
    }

    if (category.children && category.children.length > 0) {
      throw new BadRequestException(
        `Cannot delete category: it has ${category.children.length} sub-categories`,
      );
    }

    await this.categoryRepository.delete(id);
  }

  /**
   * Get products by category with pagination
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
      .leftJoinAndSelect('product.defaultVariant', 'dv')
      .where('category.id = :categoryId', { categoryId });

    if (search) {
      query.andWhere('product.name ILIKE :search', { search: `%${search}%` });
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
      relations: ['children'],
      order: { sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get categories by level (1 = root, 2 = sub, etc.)
   */
  async getByLevel(level: number): Promise<Category[]> {
    return this.categoryRepository.find({
      where: { level, is_active: true },
      relations: ['parent', 'children'],
      order: { sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get breadcrumb chain for a category (from root to this category).
   * Uses the materialized path to efficiently load the chain.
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

    // Use materialized path to load all ancestors efficiently
    const slugs = category.path.split('/');
    const breadcrumbs: Category[] = [];

    // Build each ancestor path and query
    for (let i = 0; i < slugs.length; i++) {
      const ancestorPath = slugs.slice(0, i + 1).join('/');
      const ancestor = await this.categoryRepository.findOne({
        where: { path: ancestorPath },
      });
      if (ancestor) {
        breadcrumbs.push(ancestor);
      }
    }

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
      relations: ['children', 'parent'],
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
      order: { sort_order: 'ASC' },
    });
  }

  /**
   * Get categories to show in navigation menu
   */
  async getMenuCategories(): Promise<any[]> {
    const all = await this.categoryRepository.find({
      where: { show_in_menu: true, is_active: true },
      order: { sort_order: 'ASC', name: 'ASC' },
    });

    return this.buildTree(all);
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
    // Find all descendants whose path starts with oldPath/
    const descendants = await manager.find(Category, {
      where: {},
    });

    // Filter descendants manually (LIKE 'oldPath/%')
    const affectedDescendants = descendants.filter(
      (c: Category) => c.path && c.path.startsWith(oldPath + '/'),
    );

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
    const repo = manager || this.categoryRepository;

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
   */
  private buildTree(categories: Category[]): any[] {
    const map = new Map<number, any>();
    const roots: any[] = [];

    // First pass: create map entries
    for (const cat of categories) {
      map.set(cat.id, {
        ...cat,
        children: [],
      });
    }

    // Second pass: build parent-child relationships
    for (const cat of categories) {
      const node = map.get(cat.id);
      const parentId = (cat as any).parent_id || cat.parent?.id;

      if (parentId && map.has(parentId)) {
        map.get(parentId).children.push(node);
      } else if (!parentId) {
        roots.push(node);
      }
    }

    return roots;
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }
}
