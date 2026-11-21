import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Brand } from './entities/brand.entity';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

@Injectable()
export class BrandsService {
  constructor(
    @InjectRepository(Brand)
    private readonly brandRepo: Repository<Brand>,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async create(dto: Partial<Brand>): Promise<Brand> {
    const name = dto.name || 'brand';
    const slug = dto.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const brand = this.brandRepo.create({ ...dto, slug });
    const saved = await this.brandRepo.save(brand);
    this.eventEmitter?.emit(CACHE_EVENTS.BRAND_UPDATED, { brandId: saved.id });
    return saved;
  }

  async findAll(): Promise<Brand[]> {
    const load = () =>
      this.brandRepo.find({ where: { is_active: true }, order: { name: 'ASC' } });
    if (!this.cache) return load();
    return this.cache.getOrSet(CACHE_KEYS.brands(), CACHE_TTLS.BRANDS, load);
  }

  async findOne(id: number): Promise<Brand> {
    const brand = await this.brandRepo.findOne({ where: { id } });
    if (!brand) throw new NotFoundException('Brand not found');
    return brand;
  }

  async update(id: number, dto: Partial<Brand>): Promise<Brand> {
    const brand = await this.findOne(id);
    Object.assign(brand, dto);
    const saved = await this.brandRepo.save(brand);
    this.eventEmitter?.emit(CACHE_EVENTS.BRAND_UPDATED, { brandId: id });
    return saved;
  }

  async remove(id: number): Promise<void> {
    const result = await this.brandRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('Brand not found');
    this.eventEmitter?.emit(CACHE_EVENTS.BRAND_UPDATED, { brandId: id });
  }
}
