import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, Brackets, IsNull } from 'typeorm';
import { OnEvent, EventEmitter2 } from '@nestjs/event-emitter';
import { PromoBanner, BannerTargetType, PlacementZone } from './entities/promo-banner.entity';
import { Collection } from '../collections/entities/collection.entity';
import { Category } from '../categories/entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { StorageService } from '../storage/storage.service';
import { CreatePromoBannerDto } from './dto/create-promo-banner.dto';
import { UpdatePromoBannerDto } from './dto/update-promo-banner.dto';
import { QueryPromoBannerDto } from './dto/query-promo-banner.dto';
import { BulkBannerActionDto } from './dto/bulk-action.dto';
import { ReorderBannersDto } from './dto/reorder-banners.dto';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

@Injectable()
export class PromoBannersService {
  private readonly logger = new Logger(PromoBannersService.name);

  constructor(
    @InjectRepository(PromoBanner)
    private readonly bannerRepo: Repository<PromoBanner>,

    @InjectRepository(Collection)
    private readonly collectionRepo: Repository<Collection>,

    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,

    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,

    private readonly storageService: StorageService,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CRUD
  // ═══════════════════════════════════════════════════════════════

  /**
   * Create a new promo banner with optional image upload.
   */
  async create(
    dto: CreatePromoBannerDto,
    userId: number,
    file?: Express.Multer.File,
  ): Promise<PromoBanner> {
    // 1. Validate target
    await this.validateTarget(dto);

    // 2. Validate cross-field: only one target field should be set
    this.validateTargetFields(dto);

    // 3. Build entity data
    const bannerData: Partial<PromoBanner> = {
      heading: dto.heading || null,
      sub_heading: dto.sub_heading || null,
      alt_text: dto.alt_text || null,
      cta_text: dto.cta_text || null,
      cta_color: dto.cta_color || null,
      target_type: dto.target_type,
      collection_id: dto.target_type === BannerTargetType.COLLECTION ? (dto.collection_id ?? null) : null,
      category_id: dto.target_type === BannerTargetType.CATEGORY ? (dto.category_id ?? null) : null,
      product_id: dto.target_type === BannerTargetType.PRODUCT ? (dto.product_id ?? null) : null,
      target_url: dto.target_type === BannerTargetType.EXTERNAL_URL ? (dto.target_url ?? null) : null,
      placement_zone: dto.placement_zone || PlacementZone.HERO_TOP,
      sort_order: dto.sort_order ?? 0,
      is_active: dto.is_active ?? true,
      start_at: dto.start_at ? new Date(dto.start_at) : null,
      end_at: dto.end_at ? new Date(dto.end_at) : null,
      created_by: userId,
      updated_by: userId,
    };

    // 4. Handle image upload via StorageService
    if (file) {
      const mediaAsset = await this.storageService.upload(file.buffer, {
        ownerType: 'promo_banner',
        ownerId: 0, // Will update after save
        mimeType: file.mimetype,
        originalFilename: file.originalname,
      });
      bannerData.media_asset_id = mediaAsset.id;
      bannerData.image_url = mediaAsset.url;
      bannerData.mime_type = mediaAsset.mime_type;
      bannerData.file_size = mediaAsset.size;
      bannerData.original_filename = file.originalname;
    }

    const banner = this.bannerRepo.create(bannerData);
    const saved = await this.bannerRepo.save(banner);

    this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { bannerId: saved.id });
    this.logger.log(`Banner "${saved.heading || saved.id}" created by user ${userId}`);
    return this.transformBannerResponse(saved);
  }

  /**
   * Update an existing promo banner.
   */
  async update(
    id: number,
    dto: UpdatePromoBannerDto,
    userId: number,
    file?: Express.Multer.File,
  ): Promise<PromoBanner> {
    const banner = await this.bannerRepo.findOne({ where: { id } });
    if (!banner) throw new NotFoundException(`Banner ${id} not found`);

    // 1. If target_type is being changed, validate new target
    if (dto.target_type !== undefined) {
      await this.validateTarget(dto as CreatePromoBannerDto);
      this.validateTargetFields(dto as CreatePromoBannerDto);

      // Clear previous target fields
      banner.collection_id = null;
      banner.category_id = null;
      banner.product_id = null;
      banner.target_url = null;
    }

    // 2. Apply DTO fields to entity
    const updateFields = [
      'heading', 'sub_heading', 'alt_text', 'cta_text', 'cta_color',
      'target_type', 'placement_zone', 'sort_order', 'is_active',
    ];

    for (const field of updateFields) {
      if (dto[field] !== undefined) {
        const val = dto[field];
        (banner as any)[field] = val === '' ? null : val;
      }
    }

    // Set correct target field based on target_type
    if (dto.target_type !== undefined) {
      switch (dto.target_type) {
        case BannerTargetType.COLLECTION:
          banner.collection_id = dto.collection_id ?? null;
          break;
        case BannerTargetType.CATEGORY:
          banner.category_id = dto.category_id ?? null;
          break;
        case BannerTargetType.PRODUCT:
          banner.product_id = dto.product_id ?? null;
          break;
        case BannerTargetType.EXTERNAL_URL:
          banner.target_url = dto.target_url ?? null;
          break;
        case BannerTargetType.NONE:
          // All already cleared above
          break;
      }
    }

    // Scheduling
    if (dto.start_at !== undefined) {
      banner.start_at = dto.start_at ? new Date(dto.start_at) : null;
    }
    if (dto.end_at !== undefined) {
      banner.end_at = dto.end_at ? new Date(dto.end_at) : null;
    }

    // 3. Handle image replacement
    if (file) {
      // Delete old MediaAsset if applicable
      if (banner.media_asset_id) {
        try {
          await this.storageService.delete(banner.media_asset_id);
        } catch (err) {
          this.logger.warn(`Failed to delete old MediaAsset #${banner.media_asset_id}: ${err}`);
        }
      }

      const mediaAsset = await this.storageService.upload(file.buffer, {
        ownerType: 'promo_banner',
        ownerId: id,
        mimeType: file.mimetype,
        originalFilename: file.originalname,
      });
      banner.media_asset_id = mediaAsset.id;
      banner.image_url = mediaAsset.url;
      banner.mime_type = mediaAsset.mime_type;
      banner.file_size = mediaAsset.size;
      banner.original_filename = file.originalname;
    }

    banner.updated_by = userId;
    const saved = await this.bannerRepo.save(banner);

    this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { bannerId: id });
    this.logger.log(`Banner ${id} updated by user ${userId}`);
    return this.transformBannerResponse(saved);
  }

  /**
   * Soft delete a banner.
   */
  async softDelete(id: number, userId: number): Promise<void> {
    const banner = await this.bannerRepo.findOne({ where: { id } });
    if (!banner) throw new NotFoundException(`Banner ${id} not found`);

    banner.deleted_by = userId;
    banner.is_active = false;
    await this.bannerRepo.save(banner);
    await this.bannerRepo.softRemove(banner);

    this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { bannerId: id });
    this.logger.log(`Banner ${id} soft-deleted by user ${userId}`);
  }

  /**
   * Restore a soft-deleted banner.
   */
  async restore(id: number): Promise<PromoBanner> {
    const result = await this.bannerRepo.restore(id);
    if (result.affected === 0) {
      throw new NotFoundException(`Banner ${id} not found`);
    }
    const banner = await this.bannerRepo.findOne({ where: { id } });
    if (!banner) throw new NotFoundException(`Banner ${id} not found after restore`);
    this.eventEmitter.emit('promo_banner.restored', { bannerId: id });
    return this.transformBannerResponse(banner);
  }

  // ═══════════════════════════════════════════════════════════════
  // IMAGE OPERATIONS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Upload/replace image for an existing banner.
   */
  async uploadImage(
    id: number,
    file: Express.Multer.File,
    userId: number,
  ): Promise<PromoBanner> {
    const banner = await this.bannerRepo.findOne({ where: { id } });
    if (!banner) throw new NotFoundException(`Banner ${id} not found`);

    // Delete old MediaAsset if applicable
    if (banner.media_asset_id) {
      try {
        await this.storageService.delete(banner.media_asset_id);
      } catch (err) {
        this.logger.warn(`Failed to delete old MediaAsset #${banner.media_asset_id}: ${err}`);
      }
    }

    const mediaAsset = await this.storageService.upload(file.buffer, {
      ownerType: 'promo_banner',
      ownerId: id,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
    });
    banner.media_asset_id = mediaAsset.id;
    banner.image_url = mediaAsset.url;
    banner.mime_type = mediaAsset.mime_type;
    banner.file_size = mediaAsset.size;
    banner.original_filename = file.originalname;
    banner.updated_by = userId;

    const saved = await this.bannerRepo.save(banner);
    this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { bannerId: id });
    this.logger.log(`Banner ${id} image updated by user ${userId}`);
    return this.transformBannerResponse(saved);
  }

  /**
   * Remove image from a banner.
   */
  async removeImage(id: number, userId: number): Promise<PromoBanner> {
    const banner = await this.bannerRepo.findOne({ where: { id } });
    if (!banner) throw new NotFoundException(`Banner ${id} not found`);

    // Delete MediaAsset if applicable
    if (banner.media_asset_id) {
      try {
        await this.storageService.delete(banner.media_asset_id);
      } catch (err) {
        this.logger.warn(`Failed to delete MediaAsset #${banner.media_asset_id}: ${err}`);
      }
    }

    banner.image_url = null;
    banner.mime_type = null;
    banner.file_size = null;
    banner.original_filename = null;
    banner.media_asset_id = null;
    banner.updated_by = userId;

    const saved = await this.bannerRepo.save(banner);
    this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { bannerId: id });
    this.logger.log(`Banner ${id} image removed by user ${userId}`);
    return this.transformBannerResponse(saved);
  }

  /**
   * Get raw image binary for serving (DB mode).
   * Mirrors ProductImagesController.serveImage pattern.
   */
  async getRawImage(id: number): Promise<PromoBanner | null> {
    return this.bannerRepo.findOne({ where: { id } });
  }

  // ═══════════════════════════════════════════════════════════════
  // ADMIN QUERIES
  // ═══════════════════════════════════════════════════════════════

  /**
   * Admin: list banners with search, filter, and pagination.
   */
  async findAllAdmin(query: QueryPromoBannerDto) {
    const { page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'DESC' } = query;
    const skip = (page - 1) * limit;

    const qb = this.bannerRepo
      .createQueryBuilder('banner')
      .select([
        'banner.id',
        'banner.heading',
        'banner.sub_heading',
        'banner.alt_text',
        'banner.cta_text',
        'banner.cta_color',
        'banner.image_url',
        'banner.mime_type',
        'banner.file_size',
        'banner.original_filename',
        'banner.target_type',
        'banner.collection_id',
        'banner.category_id',
        'banner.product_id',
        'banner.target_url',
        'banner.placement_zone',
        'banner.sort_order',
        'banner.is_active',
        'banner.start_at',
        'banner.end_at',
        'banner.created_by',
        'banner.updated_by',
        'banner.created_at',
        'banner.updated_at',
        'banner.deleted_at',
      ])
      .withDeleted(); // Include soft-deleted in admin view

    // Search
    if (query.search) {
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where('LOWER(banner.heading) LIKE LOWER(:search)', { search: `%${query.search}%` })
            .orWhere('LOWER(banner.cta_text) LIKE LOWER(:search)', { search: `%${query.search}%` });
        }),
      );
    }

    // Filter: placement zone
    if (query.placement_zone) {
      qb.andWhere('banner.placement_zone = :zone', { zone: query.placement_zone });
    }

    // Filter: target type
    if (query.target_type) {
      qb.andWhere('banner.target_type = :targetType', { targetType: query.target_type });
    }

    // Filter: status
    if (query.status) {
      const now = new Date();
      switch (query.status) {
        case 'active':
          qb.andWhere('banner.is_active = true')
            .andWhere('banner.deleted_at IS NULL')
            .andWhere(
              new Brackets((sub) => {
                sub.where('banner.start_at IS NULL').orWhere('banner.start_at <= :now', { now });
              }),
            )
            .andWhere(
              new Brackets((sub) => {
                sub.where('banner.end_at IS NULL').orWhere('banner.end_at >= :now', { now });
              }),
            );
          break;
        case 'inactive':
          qb.andWhere('banner.is_active = false').andWhere('banner.deleted_at IS NULL');
          break;
        case 'scheduled':
          qb.andWhere('banner.is_active = true')
            .andWhere('banner.deleted_at IS NULL')
            .andWhere('banner.start_at > :now', { now });
          break;
        case 'expired':
          qb.andWhere('banner.end_at < :now', { now })
            .andWhere('banner.deleted_at IS NULL');
          break;
      }
    }

    // Filter: date range
    if (query.date_from) {
      qb.andWhere('banner.created_at >= :dateFrom', { dateFrom: new Date(query.date_from) });
    }
    if (query.date_to) {
      qb.andWhere('banner.created_at <= :dateTo', { dateTo: new Date(query.date_to) });
    }

    // Sort
    const allowedSortFields = ['created_at', 'updated_at', 'sort_order', 'heading', 'placement_zone'];
    const safeSort = allowedSortFields.includes(sortBy) ? sortBy : 'created_at';
    qb.orderBy(`banner.${safeSort}`, sortOrder);

    // Pagination
    const [data, total] = await qb.skip(skip).take(limit).getManyAndCount();

    return {
      data: data.map((b) => this.transformBannerResponse(b)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Admin: get single banner by ID (with relations).
   */
  async findById(id: number): Promise<any> {
    const banner = await this.bannerRepo.findOne({
      where: { id },
      relations: ['collection', 'category', 'product'],
    });
    if (!banner) throw new NotFoundException(`Banner ${id} not found`);
    return this.transformBannerResponse(banner);
  }

  // ═══════════════════════════════════════════════════════════════
  // PUBLIC QUERIES
  // ═══════════════════════════════════════════════════════════════

  /**
   * Public: get active banners for a specific placement zone.
   * Applies scheduling filter.
   */
  async findActiveByZone(zone: PlacementZone): Promise<any[]> {
    const load = async () => {
      const now = new Date();

      const banners = await this.bannerRepo
        .createQueryBuilder('banner')
        .select([
          'banner.id',
          'banner.heading',
          'banner.sub_heading',
          'banner.alt_text',
          'banner.cta_text',
          'banner.cta_color',
          'banner.image_url',
          'banner.file_size',
          'banner.original_filename',
          'banner.target_type',
          'banner.collection_id',
          'banner.category_id',
          'banner.product_id',
          'banner.target_url',
          'banner.placement_zone',
          'banner.sort_order',
        ])
        .where('banner.is_active = true')
        .andWhere('banner.placement_zone = :zone', { zone })
        .andWhere(
          new Brackets((sub) => {
            sub.where('banner.start_at IS NULL').orWhere('banner.start_at <= :now', { now });
          }),
        )
        .andWhere(
          new Brackets((sub) => {
            sub.where('banner.end_at IS NULL').orWhere('banner.end_at >= :now', { now });
          }),
        )
        .orderBy('banner.sort_order', 'ASC')
        .getMany();

      return banners.map((b) => this.transformBannerResponse(b));
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.publicBannersByZone(zone),
      CACHE_TTLS.PUBLIC_BANNERS,
      load,
    );
  }

  /**
   * Public: get all active banners grouped by zone.
   */
  async findAllActive(): Promise<Record<string, any[]>> {
    const load = async () => {
      const zones = Object.values(PlacementZone);
      const entries = await Promise.all(
        zones.map(async (zone) => [zone, await this.findActiveByZone(zone)] as const),
      );
      return Object.fromEntries(entries);
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.publicBanners(),
      CACHE_TTLS.PUBLIC_BANNERS,
      load,
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // BULK ACTIONS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Bulk enable, disable, or soft-delete banners within a transaction.
   */
  async bulkAction(dto: BulkBannerActionDto, userId: number): Promise<{ affected: number }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let affected = 0;

      for (const id of dto.ids) {
        const banner = await queryRunner.manager.findOne(PromoBanner, { where: { id } });
        if (!banner) continue;

        switch (dto.action) {
          case 'enable':
            banner.is_active = true;
            banner.updated_by = userId;
            await queryRunner.manager.save(PromoBanner, banner);
            affected++;
            break;

          case 'disable':
            banner.is_active = false;
            banner.updated_by = userId;
            await queryRunner.manager.save(PromoBanner, banner);
            affected++;
            break;

          case 'delete':
            banner.deleted_by = userId;
            banner.is_active = false;
            await queryRunner.manager.save(PromoBanner, banner);
            await queryRunner.manager.softRemove(PromoBanner, banner);
            affected++;
            break;
        }
      }

      await queryRunner.commitTransaction();
      this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { ids: dto.ids, action: dto.action });
      this.logger.log(`Bulk ${dto.action}: ${affected}/${dto.ids.length} banners by user ${userId}`);
      return { affected };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Bulk ${dto.action} failed: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SORT / REORDER
  // ═══════════════════════════════════════════════════════════════

  /**
   * Atomically reorder banners within a placement zone.
   * Transaction-safe — learned from Collections Bug 3.
   */
  async reorder(dto: ReorderBannersDto): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      for (const item of dto.items) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(PromoBanner)
          .set({ sort_order: item.sort_order })
          .where('id = :id AND placement_zone = :zone', {
            id: item.id,
            zone: dto.placement_zone,
          })
          .execute();
      }

      await queryRunner.commitTransaction();
      this.eventEmitter.emit(CACHE_EVENTS.BANNER_UPDATED, { zone: dto.placement_zone });
      this.logger.log(`Reordered ${dto.items.length} banners in zone ${dto.placement_zone}`);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Reorder failed for zone ${dto.placement_zone}: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // EVENT LISTENERS — Post-hoc Target Consistency
  // ═══════════════════════════════════════════════════════════════

  /**
   * When a collection is deactivated/deleted,
   * auto-deactivate banners linking to it.
   */
  @OnEvent('collection.deactivated')
  async handleCollectionDeactivated(payload: { collectionId: number }): Promise<void> {
    const result = await this.bannerRepo
      .createQueryBuilder()
      .update(PromoBanner)
      .set({ is_active: false })
      .where('collection_id = :collectionId AND is_active = true', {
        collectionId: payload.collectionId,
      })
      .execute();

    if (result.affected && result.affected > 0) {
      this.logger.warn(
        `Auto-deactivated ${result.affected} banner(s) linked to collection ${payload.collectionId}`,
      );
    }
  }

  /**
   * When a category is deactivated,
   * auto-deactivate banners linking to it.
   */
  @OnEvent('category.deactivated')
  @OnEvent('category.deleted')
  async handleCategoryDeactivated(payload: { categoryId: number }): Promise<void> {
    const result = await this.bannerRepo
      .createQueryBuilder()
      .update(PromoBanner)
      .set({ is_active: false })
      .where('category_id = :categoryId AND is_active = true', {
        categoryId: payload.categoryId,
      })
      .execute();

    if (result.affected && result.affected > 0) {
      this.logger.warn(
        `Auto-deactivated ${result.affected} banner(s) linked to category ${payload.categoryId}`,
      );
    }
  }

  /**
   * When a product is soft-deleted,
   * auto-deactivate banners linking to it.
   */
  @OnEvent('product.deleted')
  async handleProductDeleted(payload: { productId: number }): Promise<void> {
    const result = await this.bannerRepo
      .createQueryBuilder()
      .update(PromoBanner)
      .set({ is_active: false })
      .where('product_id = :productId AND is_active = true', {
        productId: payload.productId,
      })
      .execute();

    if (result.affected && result.affected > 0) {
      this.logger.warn(
        `Auto-deactivated ${result.affected} banner(s) linked to product ${payload.productId}`,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Validates that the target entity exists and is active/available.
   */
  private async validateTarget(dto: CreatePromoBannerDto): Promise<void> {
    switch (dto.target_type) {
      case BannerTargetType.COLLECTION: {
        if (!dto.collection_id) {
          throw new BadRequestException('collection_id is required for target_type "collection"');
        }
        const collection = await this.collectionRepo.findOne({
          where: { id: dto.collection_id },
        });
        if (!collection) {
          throw new BadRequestException(`Collection ${dto.collection_id} not found`);
        }
        if (!collection.is_active) {
          throw new BadRequestException(`Collection "${collection.name}" is inactive — cannot link to inactive collection`);
        }
        break;
      }

      case BannerTargetType.CATEGORY: {
        if (!dto.category_id) {
          throw new BadRequestException('category_id is required for target_type "category"');
        }
        const category = await this.categoryRepo.findOne({
          where: { id: dto.category_id },
        });
        if (!category) {
          throw new BadRequestException(`Category ${dto.category_id} not found`);
        }
        if (!category.is_active) {
          throw new BadRequestException(`Category "${category.name}" is inactive — cannot link to inactive category`);
        }
        break;
      }

      case BannerTargetType.PRODUCT: {
        if (!dto.product_id) {
          throw new BadRequestException('product_id is required for target_type "product"');
        }
        const product = await this.productRepo.findOne({
          where: { id: dto.product_id },
        });
        if (!product) {
          throw new BadRequestException(`Product ${dto.product_id} not found or has been deleted`);
        }
        if (product.status !== 'ACTIVE') {
          throw new BadRequestException(`Product "${product.name}" is ${product.status} — cannot link to unavailable product`);
        }
        break;
      }

      case BannerTargetType.EXTERNAL_URL: {
        if (!dto.target_url) {
          throw new BadRequestException('target_url is required for target_type "external_url"');
        }
        // URL format validation handled by @IsUrl() in DTO
        break;
      }

      case BannerTargetType.NONE:
        // No target to validate
        break;
    }
  }

  /**
   * Validates that only the correct target field is set for the given target_type.
   * Prevents multiple target fields from being set simultaneously.
   */
  private validateTargetFields(dto: CreatePromoBannerDto): void {
    const fieldMap: Record<string, string | undefined | number | null> = {
      collection_id: dto.collection_id,
      category_id: dto.category_id,
      product_id: dto.product_id,
      target_url: dto.target_url,
    };

    // Which field should be set for this target_type
    const expectedField: Record<BannerTargetType, string | null> = {
      [BannerTargetType.COLLECTION]: 'collection_id',
      [BannerTargetType.CATEGORY]: 'category_id',
      [BannerTargetType.PRODUCT]: 'product_id',
      [BannerTargetType.EXTERNAL_URL]: 'target_url',
      [BannerTargetType.NONE]: null,
    };

    const expected = expectedField[dto.target_type];

    for (const [field, value] of Object.entries(fieldMap)) {
      if (field === expected) continue; // This field is allowed
      if (value !== undefined && value !== null) {
        throw new BadRequestException(
          `Field "${field}" must not be set when target_type is "${dto.target_type}"`,
        );
      }
    }
  }

  /**
   * Transform banner entity for API response.
   * Resolves image_url using the same pattern as Product's transformProductResponse:
   * image_url = entity.image_url || `/api/v1/promo-banners/${id}/raw`
   */
  private transformBannerResponse(banner: PromoBanner): any {
    if (!banner) return null;

    // Resolve image URL from MediaAsset.url (set during upload/migration)
    const hasImage = banner.image_url || banner.file_size || banner.original_filename;
    const resolvedImageUrl = banner.image_url
      || (hasImage ? `/api/v1/promo-banners/${banner.id}/raw` : null);

    return {
      id: banner.id,
      heading: banner.heading,
      sub_heading: banner.sub_heading,
      alt_text: banner.alt_text,
      cta_text: banner.cta_text,
      cta_color: banner.cta_color,
      image_url: resolvedImageUrl,
      mime_type: banner.mime_type,
      file_size: banner.file_size,
      original_filename: banner.original_filename,
      target_type: banner.target_type,
      collection_id: banner.collection_id,
      category_id: banner.category_id,
      product_id: banner.product_id,
      target_url: banner.target_url,
      placement_zone: banner.placement_zone,
      sort_order: banner.sort_order,
      is_active: banner.is_active,
      start_at: banner.start_at,
      end_at: banner.end_at,
      created_by: banner.created_by,
      updated_by: banner.updated_by,
      deleted_by: banner.deleted_by,
      created_at: banner.created_at,
      updated_at: banner.updated_at,
      deleted_at: banner.deleted_at,
      // Include resolved relations if loaded
      ...(banner.collection && { collection: { id: banner.collection.id, name: banner.collection.name } }),
      ...(banner.category && { category: { id: banner.category.id, name: banner.category.name } }),
      ...(banner.product && { product: { id: banner.product.id, name: banner.product.name } }),
    };
  }
}
