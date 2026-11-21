import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { HomepageLayoutConfig, LayoutType } from './entities/homepage-layout-config.entity';
import { PromoBanner, PlacementZone } from '../promo-banners/entities/promo-banner.entity';
import { UpdateLayoutConfigDto } from './dto/update-layout-config.dto';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

@Injectable()
export class HomepageLayoutsService {
  private readonly logger = new Logger(HomepageLayoutsService.name);

  constructor(
    @InjectRepository(HomepageLayoutConfig)
    private readonly configRepo: Repository<HomepageLayoutConfig>,

    @InjectRepository(PromoBanner)
    private readonly bannerRepo: Repository<PromoBanner>,

    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  /**
   * Public: Retrieve all active homepage layout configurations.
   * Shared cache across Customer Web and Mobile apps.
   */
  async findPublicActive(): Promise<HomepageLayoutConfig[]> {
    const load = () =>
      this.configRepo.find({
        where: { is_active: true },
        order: { placement_zone: 'ASC' },
      });

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.homepageLayouts(),
      CACHE_TTLS.HOMEPAGE_LAYOUTS,
      load,
    );
  }

  /**
   * Admin: Retrieve all configurations (both active and inactive).
   */
  async findAllAdmin(): Promise<HomepageLayoutConfig[]> {
    return this.configRepo.find({
      order: { placement_zone: 'ASC' },
    });
  }

  /**
   * Admin: Get single layout config by ID.
   */
  async findOneById(id: number): Promise<HomepageLayoutConfig> {
    const config = await this.configRepo.findOne({
      where: { id },
      relations: ['updater'],
    });
    if (!config) {
      throw new NotFoundException(`Layout configuration with ID ${id} not found`);
    }
    return config;
  }

  /**
   * Admin: Update layout configuration with business rules verification.
   */
  async update(
    id: number,
    dto: UpdateLayoutConfigDto,
    userId: number,
  ): Promise<HomepageLayoutConfig> {
    const config = await this.configRepo.findOne({ where: { id } });
    if (!config) {
      this.logger.warn(`Unauthorized or invalid layout update attempt for ID ${id} by user ${userId}`);
      throw new NotFoundException(`Layout configuration with ID ${id} not found`);
    }

    // 1. Resolve new layout_type (either from dto or existing)
    const targetLayoutType = dto.layout_type ?? config.layout_type;

    // 2. Count current active, non-deleted banners for this placement zone
    const activeBannerCount = await this.bannerRepo.count({
      where: {
        placement_zone: config.placement_zone,
        is_active: true,
        deleted_at: IsNull(),
      },
    });

    // 3. Enforce Layout Capability Matrix validation rules
    this.validateCapabilityMatrix(targetLayoutType, activeBannerCount, config.placement_zone);

    // 4. Update fields
    if (dto.layout_type !== undefined) {
      config.layout_type = dto.layout_type;
    }
    if (dto.is_active !== undefined) {
      config.is_active = dto.is_active;
    }
    if (dto.settings !== undefined) {
      // Shallow merge or replace settings object
      config.settings = {
        ...config.settings,
        ...dto.settings,
      };
    }

    config.updated_by = userId;

    const saved = await this.configRepo.save(config);
    this.eventEmitter?.emit(CACHE_EVENTS.HOMEPAGE_LAYOUT_UPDATED, { layoutId: saved.id, zone: saved.placement_zone });
    this.logger.log(
      `Layout config for zone "${saved.placement_zone}" updated to "${saved.layout_type}" by user ${userId}`,
    );

    return this.findOneById(saved.id);
  }

  /**
   * Validates banner counts against the layout capability matrix.
   */
  private validateCapabilityMatrix(
    layoutType: LayoutType,
    bannerCount: number,
    zone: PlacementZone,
  ): void {
    switch (layoutType) {
      case LayoutType.CAROUSEL:
        if (bannerCount < 1) {
          throw new BadRequestException(
            `Carousel layout in zone "${zone}" requires at least 1 active banner. Currently has ${bannerCount}.`,
          );
        }
        break;

      case LayoutType.SINGLE:
      case LayoutType.STRIP:
        if (bannerCount !== 1) {
          throw new BadRequestException(
            `${layoutType === LayoutType.SINGLE ? 'Single Banner' : 'Horizontal Strip'} layout in zone "${zone}" requires exactly 1 active banner. Currently has ${bannerCount}.`,
          );
        }
        break;

      case LayoutType.TWO_COLUMN:
      case LayoutType.SPLIT:
        if (bannerCount !== 2) {
          throw new BadRequestException(
            `${layoutType === LayoutType.TWO_COLUMN ? 'Two Column' : 'Split Banner'} layout in zone "${zone}" requires exactly 2 active banners. Currently has ${bannerCount}.`,
          );
        }
        break;

      case LayoutType.HERO_SIDE:
        if (bannerCount !== 3) {
          throw new BadRequestException(
            `Hero + Side Banner layout in zone "${zone}" requires exactly 3 active banners. Currently has ${bannerCount}.`,
          );
        }
        break;

      case LayoutType.GRID:
        if (bannerCount < 3 || bannerCount % 3 !== 0) {
          throw new BadRequestException(
            `Grid layout in zone "${zone}" requires banner count to be a multiple of 3 (3, 6, 9). Currently has ${bannerCount}.`,
          );
        }
        break;

      case LayoutType.HERO_CARDS:
        if (bannerCount < 3 || bannerCount > 5) {
          throw new BadRequestException(
            `Hero + Cards layout in zone "${zone}" requires between 3 and 5 active banners. Currently has ${bannerCount}.`,
          );
        }
        break;

      default:
        throw new BadRequestException(`Unsupported layout style "${layoutType}"`);
    }
  }
}
