import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Collection } from './entities/collection.entity';
import { CollectionProduct } from './entities/collection-product.entity';
import { Product } from '../products/entities/product.entity';
import { CreateCollectionDto } from './dto/create-collection.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';
import { CollectionRules } from './interfaces/collection-rules.interface';
import { StorageService } from '../storage/storage.service';
import { RedisCacheService } from '../redis/redis-cache.service';
import { DistributedLockService } from '../redis/distributed-lock.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';
import { stripStaffOnlyFields } from '../common/serialization/staff-only-fields';

@Injectable()
export class CollectionsService {
  private readonly logger = new Logger(CollectionsService.name);

  constructor(
    @InjectRepository(Collection)
    private readonly collectionRepo: Repository<Collection>,
    @InjectRepository(CollectionProduct)
    private readonly collectionProductRepo: Repository<CollectionProduct>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly storageService: StorageService,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly distributedLock?: DistributedLockService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CRUD
  // ═══════════════════════════════════════════════════════════════

  async create(dto: CreateCollectionDto): Promise<Collection> {
    const slugInput = dto.slug || dto.name;
    const slug = this.generateSlug(slugInput);

    // Validate rules for auto collections
    if (dto.type === 'auto') {
      if (!dto.rules || !dto.rules.filters || Object.keys(dto.rules.filters).length === 0) {
        throw new BadRequestException('Auto collections require rules with at least one filter');
      }
      this.validateRules(dto.rules);
    }

    // Strip rules from manual collections
    if (dto.type === 'manual') {
      dto.rules = undefined as any;
    }

    const collection = this.collectionRepo.create({
      ...dto,
      slug,
    });

    const saved = await this.collectionRepo.save(collection);
    this.logger.log(`Collection "${dto.name}" (${dto.type}) created`);

    // Auto-populate if auto collection
    if (saved.type === 'auto' && saved.rules) {
      await this.refreshCollection(saved.id);
    }

    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId: saved.id });
    return this.findOneById(saved.id);
  }

  async update(id: number, dto: UpdateCollectionDto): Promise<Collection> {
    const collection = await this.collectionRepo.findOne({ where: { id } });
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);

    // BUG-06: Validate type changes properly
    if (dto.type && dto.type !== collection.type) {
      if (dto.type === 'auto') {
        // Manual → Auto: require rules
        if (!dto.rules || !dto.rules.filters || Object.keys(dto.rules.filters).length === 0) {
          throw new BadRequestException('Switching to auto requires rules with at least one filter');
        }
        this.validateRules(dto.rules);
      } else if (dto.type === 'manual') {
        // Auto → Manual: clear rules and auto-generated products
        dto.rules = undefined as any;
        await this.collectionProductRepo.delete({ collection: { id } } as any);
        this.logger.log(`Cleared auto-generated products for collection ${id} (type change to manual)`);
      }
    } else if (dto.rules) {
      this.validateRules(dto.rules);
    }

    Object.assign(collection, dto);
    
    // Always sanitize slug before saving (in case dto.slug was provided)
    if (dto.slug !== undefined) {
      collection.slug = this.generateSlug(dto.slug || dto.name || collection.name);
    }
    await this.collectionRepo.save(collection);

    // Emit deactivation event for promo banner consistency
    if (dto.is_active === false) {
      this.eventEmitter.emit('collection.deactivated', { collectionId: id });
    }

    // Re-run rules if auto collection rules changed
    if (collection.type === 'auto' && dto.rules) {
      await this.refreshCollection(id);
    }

    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId: id });
    return this.findOneById(id);
  }

  async remove(id: number): Promise<void> {
    const collection = await this.collectionRepo.findOne({ where: { id } });
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);
    await this.collectionRepo.delete(id);
    this.eventEmitter?.emit('collection.deactivated', { collectionId: id });
    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId: id });
    this.logger.log(`Collection "${collection.name}" deleted`);
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERIES
  // ═══════════════════════════════════════════════════════════════

  async findAll(): Promise<Collection[]> {
    return this.collectionRepo.find({
      where: { is_active: true },
      order: { display_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Admin: returns ALL collections (including inactive) with product counts.
   */
  async findAllForAdmin(): Promise<Collection[]> {
    // Use QueryBuilder to filter out soft-deleted/inactive products properly
    const collections = await this.collectionRepo.find({
      order: { display_order: 'ASC', name: 'ASC' },
    });

    // Load collection_products with proper product status filtering
    for (const col of collections) {
      const cps = await this.collectionProductRepo
        .createQueryBuilder('cp')
        .innerJoinAndSelect('cp.product', 'product')
        .leftJoinAndSelect('product.images', 'images')
        .leftJoinAndSelect('product.variants', 'variants')
        .where('cp.collection_id = :colId', { colId: col.id })
        .andWhere('product.status = :status', { status: 'ACTIVE' })
        .andWhere('product.deleted_at IS NULL')
        .orderBy('cp.display_order', 'ASC')
        .getMany();
      col.collection_products = cps;
    }
    return collections;
  }

  async findFeatured(): Promise<Collection[]> {
    return this.collectionRepo.find({
      where: { is_featured: true, is_active: true },
      order: { display_order: 'ASC' },
    });
  }

  async findOneById(id: number): Promise<Collection> {
    const collection = await this.collectionRepo.findOne({
      where: { id },
    });
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);

    // Use QueryBuilder to properly load nested product relations
    const collectionProducts = await this.collectionProductRepo
      .createQueryBuilder('cp')
      .innerJoinAndSelect('cp.product', 'product')
      .leftJoinAndSelect('product.images', 'images')

      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.inventory', 'inventory')
      .leftJoinAndSelect('product.variants', 'variants')
      .leftJoinAndSelect('product.tags', 'tags')
      .where('cp.collection_id = :colId', { colId: collection.id })
      .orderBy('cp.display_order', 'ASC')
      .getMany();

    collection.collection_products = collectionProducts;
    return collection;
  }

  async findBySlug(slug: string): Promise<Collection> {
    const load = async () => {
      const isId = /^\d+$/.test(slug);

      // First get the collection itself
      const collection = await this.collectionRepo.findOne({
        where: isId
          ? { id: Number(slug), is_active: true }
          : { slug, is_active: true },
      });
      if (!collection) throw new NotFoundException(`Collection "${slug}" not found`);

      // Use QueryBuilder to properly load nested product relations
      // (.find() with relations fails because CollectionProduct has eager:true on product)
      const collectionProducts = await this.collectionProductRepo
        .createQueryBuilder('cp')
        .innerJoinAndSelect('cp.product', 'product')
        .leftJoinAndSelect('product.images', 'images')
        .leftJoinAndSelect('product.category', 'category')
        .leftJoinAndSelect('product.inventory', 'inventory')
        .leftJoinAndSelect('product.variants', 'variants')
        .leftJoinAndSelect('product.tags', 'tags')
        .where('cp.collection_id = :colId', { colId: collection.id })
        .andWhere('product.status = :status', { status: 'ACTIVE' })
        .orderBy('cp.display_order', 'ASC')
        .getMany();

      collection.collection_products = collectionProducts;
      return stripStaffOnlyFields(collection) as Collection;
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.collectionBySlug(slug),
      CACHE_TTLS.COLLECTION_DETAIL,
      load,
    );
  }

  /**
   * Get featured collections with limited products (for homepage).
   * Shared cache across Customer Web and Mobile apps; parallelizes per-collection
   * queries on cold miss to avoid sequential N+1 latency.
   */
  async getHomepageCollections(productLimit = 10): Promise<any[]> {
    const load = async () => {
      const collections = await this.collectionRepo.find({
        where: { is_featured: true, is_active: true },
        order: { display_order: 'ASC' },
      });

      const result = await Promise.all(
        collections.map(async (col) => {
          const [products, totalCount] = await Promise.all([
            this.collectionProductRepo
              .createQueryBuilder('cp')
              .innerJoinAndSelect('cp.product', 'product')
              .leftJoinAndSelect('product.images', 'images')
              .leftJoinAndSelect('product.category', 'category')
              .leftJoinAndSelect('product.inventory', 'inventory')
              .leftJoinAndSelect('product.variants', 'variants')
              .where('cp.collection_id = :colId', { colId: col.id })
              .andWhere('product.status = :status', { status: 'ACTIVE' })
              .orderBy('cp.display_order', 'ASC')
              .take(productLimit)
              .getMany(),
            this.collectionProductRepo
              .createQueryBuilder('cp')
              .innerJoin('cp.product', 'product')
              .where('cp.collection_id = :colId', { colId: col.id })
              .andWhere('product.status = :status', { status: 'ACTIVE' })
              .getCount(),
          ]);

          return {
            id: col.id,
            name: col.name,
            slug: col.slug,
            description: col.description,
            type: col.type,
            image_url: col.image_url,
            products: stripStaffOnlyFields(products.map((cp) => cp.product)),
            total_products: totalCount,
          };
        }),
      );

      return result;
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.homepageCollections(productLimit),
      CACHE_TTLS.HOMEPAGE_COLLECTIONS,
      load,
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // MANUAL COLLECTION PRODUCTS
  // ═══════════════════════════════════════════════════════════════

  async addProducts(collectionId: number, productIds: number[]): Promise<CollectionProduct[]> {
    const collection = await this.collectionRepo.findOne({ where: { id: collectionId } });
    if (!collection) throw new NotFoundException(`Collection ${collectionId} not found`);

    if (collection.type !== 'manual') {
      throw new BadRequestException('Cannot manually add products to an auto collection');
    }

    const maxOrder = await this.collectionProductRepo
      .createQueryBuilder('cp')
      .select('MAX(cp.display_order)', 'max')
      .where('cp.collection_id = :collectionId', { collectionId })
      .getRawOne();
    let nextOrder = (maxOrder?.max || 0) + 1;

    // Bulk verify products exist
    const validProducts = await this.productRepo
      .createQueryBuilder('p')
      .where('p.id IN (:...ids)', { ids: productIds })
      .andWhere('p.status = :status', { status: 'ACTIVE' })
      .getMany();
    const validIds = new Set(validProducts.map((p) => p.id));

    // Bulk check existing to skip duplicates
    const existingCps = await this.collectionProductRepo.find({
      where: { collection: { id: collectionId } },
      relations: ['product'],
    });
    const existingIds = new Set(existingCps.map((cp) => (cp.product as any)?.id || cp.product));

    const toInsert: CollectionProduct[] = [];
    for (const productId of productIds) {
      if (!validIds.has(productId)) {
        this.logger.warn(`Product ${productId} not found or inactive, skipping`);
        continue;
      }
      if (existingIds.has(productId)) continue;

      toInsert.push(
        this.collectionProductRepo.create({
          collection: { id: collectionId } as any,
          product: { id: productId } as any,
          display_order: nextOrder++,
        }),
      );
    }

    const added = toInsert.length > 0 ? await this.collectionProductRepo.save(toInsert) : [];
    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId });
    this.logger.log(`Added ${added.length} products to collection "${collection.name}"`);
    return added;
  }

  async removeProduct(collectionId: number, productId: number): Promise<void> {
    const collection = await this.collectionRepo.findOne({ where: { id: collectionId } });
    if (!collection) throw new NotFoundException(`Collection ${collectionId} not found`);

    if (collection.type !== 'manual') {
      throw new BadRequestException('Cannot manually remove products from an auto collection');
    }

    const cp = await this.collectionProductRepo.findOne({
      where: { collection: { id: collectionId }, product: { id: productId } },
    });
    if (!cp) throw new NotFoundException('Product not found in this collection');

    await this.collectionProductRepo.delete(cp.id);
    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId });
  }

  async reorderProducts(
    collectionId: number,
    items: { product_id: number; display_order: number }[],
  ): Promise<void> {
    const collection = await this.collectionRepo.findOne({ where: { id: collectionId } });
    if (!collection) throw new NotFoundException(`Collection ${collectionId} not found`);

    // Bulk update using a single transaction
    await this.dataSource.transaction(async (manager) => {
      for (const item of items) {
        await manager
          .createQueryBuilder()
          .update(CollectionProduct)
          .set({ display_order: item.display_order })
          .where('collection_id = :collectionId AND product_id = :productId', {
            collectionId,
            productId: item.product_id,
          })
          .execute();
      }
    });

    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId });
    this.logger.log(`Reordered ${items.length} products in collection "${collection.name}"`);
  }

  // ═══════════════════════════════════════════════════════════════
  // IMAGE UPLOAD & SERVING
  // ═══════════════════════════════════════════════════════════════

  async uploadImage(id: number, file: Express.Multer.File): Promise<Collection> {
    const collection = await this.collectionRepo.findOne({ where: { id } });
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);

    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    const maxSize = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSize) {
      throw new BadRequestException('File size exceeds 5MB limit');
    }

    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Only image files are allowed');
    }

    // Delete old MediaAsset if exists
    if (collection.media_asset_id) {
      try {
        await this.storageService.delete(collection.media_asset_id);
      } catch (err) {
        this.logger.warn(`Failed to delete old MediaAsset #${collection.media_asset_id}: ${err}`);
      }
    }

    // Upload via StorageService
    const mediaAsset = await this.storageService.upload(file.buffer, {
      ownerType: 'collection',
      ownerId: id,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
    });

    collection.media_asset_id = mediaAsset.id;
    collection.image_url = mediaAsset.url;
    collection.mime_type = mediaAsset.mime_type;

    await this.collectionRepo.save(collection);
    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId: id });
    this.logger.log(`Uploaded image for collection "${collection.name}"`);

    return collection;
  }

  async removeImage(id: number): Promise<Collection> {
    const collection = await this.collectionRepo.findOne({ where: { id } });
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);

    // Delete MediaAsset if exists
    if (collection.media_asset_id) {
      try {
        await this.storageService.delete(collection.media_asset_id);
      } catch (err) {
        this.logger.warn(`Failed to delete MediaAsset #${collection.media_asset_id}: ${err}`);
      }
    }

    collection.mime_type = null as any;
    collection.image_url = null as any;
    collection.media_asset_id = null as any;

    await this.collectionRepo.save(collection);
    this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId: id });
    this.logger.log(`Removed image for collection "${collection.name}"`);

    return collection;
  }

  /**
   * Fetch collection image record for redirect to storage URL.
   */
  async getRawImage(id: number): Promise<{ image_url: string; mime_type: string; media_asset_id: number | null }> {
    const collection = await this.collectionRepo.findOne({
      where: { id },
      select: ['image_url', 'mime_type', 'media_asset_id'],
    });
    
    if (!collection) throw new NotFoundException(`Collection ${id} not found`);
    return collection;
  }

  // ═══════════════════════════════════════════════════════════════
  // RULES ENGINE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Refresh an auto collection by executing its rules.
   * Clears existing products and repopulates based on rules.
   */
  async refreshCollection(collectionId: number): Promise<{ added: number; removed: number }> {
    const collection = await this.collectionRepo.findOne({ where: { id: collectionId } });
    if (!collection) throw new NotFoundException(`Collection ${collectionId} not found`);

    if (collection.type !== 'auto' || !collection.rules) {
      throw new BadRequestException('Only auto collections with rules can be refreshed');
    }

    const startTime = Date.now();

    try {
      // Execute rules to get matching product IDs
      const matchingProducts = await this.executeRules(collection.rules);

      // Get current products in collection
      const currentProducts = await this.collectionProductRepo.find({
        where: { collection: { id: collectionId } },
      });
      const currentIds = new Set(currentProducts.map((cp) => (cp.product as any)?.id || cp.product));

      // Calculate diff
      const newIds = new Set(matchingProducts.map((p) => p.id));
      const toRemove = currentProducts.filter((cp) => {
        const pid = (cp.product as any)?.id || cp.product;
        return !newIds.has(pid);
      });
      const toAdd = matchingProducts.filter((p) => !currentIds.has(p.id));

      // Remove outdated
      if (toRemove.length > 0) {
        await this.collectionProductRepo.delete(toRemove.map((cp) => cp.id));
      }

      // Add new matches
      let order = currentProducts.length - toRemove.length;
      for (const product of toAdd) {
        const cp = this.collectionProductRepo.create({
          collection: { id: collectionId } as any,
          product: { id: product.id } as any,
          display_order: order++,
        });
        await this.collectionProductRepo.save(cp);
      }

      // Update last_refreshed_at
      await this.collectionRepo.update(collectionId, {
        last_refreshed_at: new Date(),
      });

      this.eventEmitter?.emit(CACHE_EVENTS.COLLECTION_UPDATED, { collectionId });
      const elapsed = Date.now() - startTime;
      this.logger.log(
        `Refreshed collection "${collection.name}": +${toAdd.length} -${toRemove.length} (${elapsed}ms)`,
      );

      return { added: toAdd.length, removed: toRemove.length };
    } catch (error) {
      const elapsed = Date.now() - startTime;
      this.logger.error(
        `Failed to refresh collection "${collection.name}" (${elapsed}ms): ${error.message}`,
      );
      throw error;
    }
  }

  /**
   * Execute collection rules and return matching products.
   * This is the core rules engine.
   */
  private async executeRules(rules: CollectionRules): Promise<Product[]> {
    const qb = this.productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.variants', 'variants')
      .where('product.status = :status', { status: 'ACTIVE' });

    const { filters, sort, limit } = rules;

    if (filters) {
      // Tag filter
      if (filters.tags && filters.tags.length > 0) {
        if (filters.tagMatch === 'all') {
          // Product must have ALL specified tags
          for (let i = 0; i < filters.tags.length; i++) {
            qb.andWhere(
              `EXISTS (SELECT 1 FROM product_tags pt${i} WHERE pt${i}.product_id = product.id AND pt${i}.tag = :tag${i})`,
              { [`tag${i}`]: filters.tags[i] },
            );
          }
        } else {
          // Product must have ANY of the specified tags
          qb.andWhere(
            'EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id = product.id AND pt.tag IN (:...tags))',
            { tags: filters.tags },
          );
        }
      }

      // Category filter
      if (filters.categories && filters.categories.length > 0) {
        qb.andWhere('product.category_id IN (:...categories)', {
          categories: filters.categories,
        });
      }

      // Rating filter
      if (filters.minRating !== undefined) {
        qb.andWhere('product.average_rating >= :minRating', {
          minRating: filters.minRating,
        });
      }

      // In-stock filter
      if (filters.inStock) {
        qb.andWhere(
          'EXISTS (SELECT 1 FROM warehouse_stock ws WHERE ws.product_id = product.id AND ws.stock - ws.reserved_stock > 0)',
        );
      }

      // Created after filter (supports ISO dates and relative dates like "30 days")
      if (filters.createdAfter) {
        const afterDate = this.parseRelativeDate(filters.createdAfter);
        qb.andWhere('product.created_at >= :createdAfter', { createdAfter: afterDate });
      }

      // Has discount filter
      if (filters.hasDiscount) {
        qb.andWhere(
          'variants.compare_at_price IS NOT NULL AND variants.compare_at_price > variants.price',
        );
      }

      // Featured filter
      if (filters.isFeatured) {
        qb.andWhere('product.is_featured = true');
      }
    }

    // Sorting
    if (sort) {
      switch (sort.field) {
        case 'createdAt':
          qb.orderBy('product.created_at', sort.order);
          break;
        case 'rating':
          qb.orderBy('product.average_rating', sort.order);
          break;
        case 'price':
          qb.orderBy('variants.price', sort.order);
          break;
        case 'name':
          qb.orderBy('product.name', sort.order);
          break;
        case 'sales':
          qb.orderBy('product.total_reviews', sort.order); // Proxy for sales
          break;
        default:
          qb.orderBy('product.created_at', 'DESC');
      }
    } else {
      qb.orderBy('product.created_at', 'DESC');
    }

    // Limit (max 100)
    const maxProducts = Math.min(limit || 50, 100);
    qb.take(maxProducts);

    return qb.getMany();
  }

  // ═══════════════════════════════════════════════════════════════
  // CRON: AUTO-REFRESH
  // ═══════════════════════════════════════════════════════════════

  /**
   * Hourly cron job: refresh all active auto collections.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async refreshAllAutoCollections(): Promise<void> {
    const run = async () => {
      this.logger.log('⏰ Cron: Refreshing all auto collections...');
      const startTime = Date.now();

      const autoCollections = await this.collectionRepo.find({
        where: { type: 'auto', is_active: true },
      });

      let refreshed = 0;
      let errors = 0;

      for (const collection of autoCollections) {
        try {
          await this.refreshCollection(collection.id);
          refreshed++;
        } catch (error) {
          errors++;
          this.logger.error(`Failed to refresh "${collection.name}": ${error.message}`);
        }
      }

      const elapsed = Date.now() - startTime;
      this.logger.log(
        `⏰ Cron complete: ${refreshed}/${autoCollections.length} refreshed, ${errors} errors (${elapsed}ms)`,
      );
    };

    if (this.distributedLock) {
      await this.distributedLock.withLock('cron:auto-collections-refresh', 10 * 60_000, run);
      return;
    }
    await run();
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  private validateRules(rules: CollectionRules): void {
    // Validate filters exist and are not empty
    if (!rules.filters) {
      throw new BadRequestException('Rules must include a filters object');
    }

    // Check that at least one meaningful filter is set
    const f = rules.filters;
    const hasAnyFilter =
      (f.tags && f.tags.length > 0) ||
      (f.categories && f.categories.length > 0) ||
      f.minRating !== undefined ||
      f.inStock ||
      f.createdAfter ||
      f.hasDiscount ||
      f.isFeatured;

    if (!hasAnyFilter) {
      throw new BadRequestException('Auto collection rules must have at least one active filter');
    }

    if (rules.sort) {
      const validSortFields = ['createdAt', 'sales', 'rating', 'price', 'name'];
      if (!validSortFields.includes(rules.sort.field)) {
        throw new BadRequestException(
          `Invalid sort field "${rules.sort.field}". Valid: ${validSortFields.join(', ')}`,
        );
      }
      if (!['ASC', 'DESC'].includes(rules.sort.order)) {
        throw new BadRequestException('Sort order must be "ASC" or "DESC"');
      }
    }

    if (rules.limit !== undefined && (rules.limit < 1 || rules.limit > 100)) {
      throw new BadRequestException('Limit must be between 1 and 100');
    }
  }

  /**
   * Parses relative date strings like "30 days" or ISO dates.
   */
  private parseRelativeDate(input: string): Date {
    // Try relative format: "N days", "N hours", "N weeks"
    const relativeMatch = input.match(/^(\d+)\s*(days?|hours?|weeks?|months?)$/i);
    if (relativeMatch) {
      const amount = parseInt(relativeMatch[1], 10);
      const unit = relativeMatch[2].toLowerCase();
      const now = new Date();

      switch (true) {
        case unit.startsWith('day'):
          now.setDate(now.getDate() - amount);
          break;
        case unit.startsWith('hour'):
          now.setHours(now.getHours() - amount);
          break;
        case unit.startsWith('week'):
          now.setDate(now.getDate() - amount * 7);
          break;
        case unit.startsWith('month'):
          now.setMonth(now.getMonth() - amount);
          break;
      }
      return now;
    }

    // Try ISO date
    const date = new Date(input);
    if (isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid date format: "${input}". Use ISO date or "N days/hours/weeks/months"`);
    }
    return date;
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  // ═══════════════════════════════════════════════════════════════
  // EVENT LISTENERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * When a product is soft-deleted, proactively remove all collection_products
   * rows referencing it. This prevents dead references from accumulating and
   * avoids null-product issues when loading collection contents.
   */
  @OnEvent('product.deleted')
  async handleProductDeleted(payload: { productId: number }): Promise<void> {
    try {
      const result = await this.collectionProductRepo
        .createQueryBuilder()
        .delete()
        .where('product_id = :productId', { productId: payload.productId })
        .execute();

      if (result.affected && result.affected > 0) {
        this.logger.warn(
          `Removed ${result.affected} collection_products row(s) for deleted product ${payload.productId}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Failed to cleanup collection_products for product ${payload.productId}: ${err.message}`,
      );
    }
  }
}
