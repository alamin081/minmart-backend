import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Tag } from './entities/tag.entity';
import { ProductTag } from '../products/entities/product-tag.entity';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

@Injectable()
export class TagsService {
  constructor(
    @InjectRepository(Tag) private readonly tagRepo: Repository<Tag>,
    @InjectRepository(ProductTag) private readonly productTagRepo: Repository<ProductTag>,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async create(dto: { name: string }): Promise<Tag> {
    const slug = dto.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const saved = await this.tagRepo.save(this.tagRepo.create({ name: dto.name, slug }));
    this.eventEmitter?.emit(CACHE_EVENTS.TAG_UPDATED, { tagId: saved.id });
    return saved;
  }

  async findAll(): Promise<Tag[]> {
    const load = () => this.tagRepo.find({ order: { name: 'ASC' } });
    if (!this.cache) return load();
    return this.cache.getOrSet(CACHE_KEYS.tags(), CACHE_TTLS.TAGS, load);
  }

  async remove(id: number): Promise<void> {
    const result = await this.tagRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('Tag not found');
    this.eventEmitter?.emit(CACHE_EVENTS.TAG_UPDATED, { tagId: id });
  }

  async addToProduct(productId: number, tagId: number): Promise<ProductTag> {
    const saved = await this.productTagRepo.save(
      this.productTagRepo.create({ product: { id: productId } as any, tag: { id: tagId } as any }),
    );
    this.eventEmitter?.emit(CACHE_EVENTS.TAG_UPDATED, { productId, tagId });
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
    return saved;
  }

  async removeFromProduct(productId: number, tagId: number): Promise<void> {
    await this.productTagRepo.delete({ product: { id: productId } as any, tag: { id: tagId } as any });
    this.eventEmitter?.emit(CACHE_EVENTS.TAG_UPDATED, { productId, tagId });
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
  }

  async getProductTags(productId: number): Promise<ProductTag[]> {
    return this.productTagRepo.find({ where: { product: { id: productId } }, relations: ['tag'] });
  }
}
