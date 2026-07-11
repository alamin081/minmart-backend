import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HomepageLayoutsService } from './homepage-layouts.service';
import { HomepageLayoutConfig, LayoutType } from './entities/homepage-layout-config.entity';
import { PromoBanner, PlacementZone } from '../promo-banners/entities/promo-banner.entity';
import { NotFoundException, BadRequestException } from '@nestjs/common';

describe('HomepageLayoutsService', () => {
  let service: HomepageLayoutsService;
  let configRepo: jest.Mocked<Repository<HomepageLayoutConfig>>;
  let bannerRepo: jest.Mocked<Repository<PromoBanner>>;

  const mockConfigRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const mockBannerRepo = {
    count: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HomepageLayoutsService,
        {
          provide: getRepositoryToken(HomepageLayoutConfig),
          useValue: mockConfigRepo,
        },
        {
          provide: getRepositoryToken(PromoBanner),
          useValue: mockBannerRepo,
        },
      ],
    }).compile();

    service = module.get<HomepageLayoutsService>(HomepageLayoutsService);
    configRepo = module.get(getRepositoryToken(HomepageLayoutConfig));
    bannerRepo = module.get(getRepositoryToken(PromoBanner));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('findPublicActive', () => {
    it('should return active layout configurations sorted by placement_zone', async () => {
      const mockConfigs = [
        { id: 1, placement_zone: PlacementZone.HERO_TOP, layout_type: LayoutType.CAROUSEL, is_active: true },
        { id: 2, placement_zone: PlacementZone.BOTTOM, layout_type: LayoutType.SINGLE, is_active: true },
      ];
      configRepo.find.mockResolvedValue(mockConfigs as any);

      const result = await service.findPublicActive();

      expect(result).toEqual(mockConfigs);
      expect(configRepo.find).toHaveBeenCalledWith({
        where: { is_active: true },
        order: { placement_zone: 'ASC' },
      });
    });
  });

  describe('update', () => {
    const userId = 42;
    const existingConfig = {
      id: 1,
      placement_zone: PlacementZone.HERO_TOP,
      layout_type: LayoutType.CAROUSEL,
      settings: { auto_play: true },
      is_active: true,
      updated_by: null,
    } as HomepageLayoutConfig;

    it('should throw NotFoundException if config does not exist', async () => {
      configRepo.findOne.mockResolvedValue(null);

      await expect(
        service.update(999, { layout_type: LayoutType.SINGLE }, userId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should successfully update layout to SINGLE when there is exactly 1 banner', async () => {
      configRepo.findOne.mockResolvedValueOnce(existingConfig);
      bannerRepo.count.mockResolvedValueOnce(1); // 1 active banner in zone
      configRepo.save.mockImplementation(async (x) => x as any);
      configRepo.findOne.mockResolvedValueOnce({
        ...existingConfig,
        layout_type: LayoutType.SINGLE,
        updated_by: userId,
      });

      const result = await service.update(1, { layout_type: LayoutType.SINGLE }, userId);

      expect(result.layout_type).toBe(LayoutType.SINGLE);
      expect(configRepo.save).toHaveBeenCalled();
    });

    it('should throw BadRequestException for SINGLE layout if active banner count !== 1', async () => {
      configRepo.findOne.mockResolvedValue(existingConfig);
      bannerRepo.count.mockResolvedValue(3); // 3 active banners in zone

      await expect(
        service.update(1, { layout_type: LayoutType.SINGLE }, userId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should successfully update layout to HERO_SIDE when there are exactly 3 banners', async () => {
      configRepo.findOne.mockResolvedValueOnce(existingConfig);
      bannerRepo.count.mockResolvedValueOnce(3); // Exactly 3 banners
      configRepo.save.mockImplementation(async (x) => x as any);
      configRepo.findOne.mockResolvedValueOnce({
        ...existingConfig,
        layout_type: LayoutType.HERO_SIDE,
        updated_by: userId,
      });

      const result = await service.update(1, { layout_type: LayoutType.HERO_SIDE }, userId);

      expect(result.layout_type).toBe(LayoutType.HERO_SIDE);
    });

    it('should throw BadRequestException for HERO_SIDE layout if active banner count !== 3', async () => {
      configRepo.findOne.mockResolvedValue(existingConfig);
      bannerRepo.count.mockResolvedValue(2); // Only 2 banners

      await expect(
        service.update(1, { layout_type: LayoutType.HERO_SIDE }, userId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should successfully update layout to GRID when banners count is a multiple of 3', async () => {
      configRepo.findOne.mockResolvedValueOnce(existingConfig);
      bannerRepo.count.mockResolvedValueOnce(6); // 6 banners (multiple of 3)
      configRepo.save.mockImplementation(async (x) => x as any);
      configRepo.findOne.mockResolvedValueOnce({
        ...existingConfig,
        layout_type: LayoutType.GRID,
        updated_by: userId,
      });

      const result = await service.update(1, { layout_type: LayoutType.GRID }, userId);

      expect(result.layout_type).toBe(LayoutType.GRID);
    });

    it('should throw BadRequestException for GRID layout if banner count is not a multiple of 3', async () => {
      configRepo.findOne.mockResolvedValue(existingConfig);
      bannerRepo.count.mockResolvedValue(5); // 5 banners

      await expect(
        service.update(1, { layout_type: LayoutType.GRID }, userId),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
