import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Tag } from './entities/tag.entity';
import { ProductTag } from '../products/entities/product-tag.entity';

@Injectable()
export class TagsService {
  constructor(
    @InjectRepository(Tag) private readonly tagRepo: Repository<Tag>,
    @InjectRepository(ProductTag) private readonly productTagRepo: Repository<ProductTag>,
  ) {}

  async create(dto: { name: string }): Promise<Tag> {
    const slug = dto.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    return this.tagRepo.save(this.tagRepo.create({ name: dto.name, slug }));
  }

  async findAll(): Promise<Tag[]> {
    return this.tagRepo.find({ order: { name: 'ASC' } });
  }

  async remove(id: number): Promise<void> {
    const result = await this.tagRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('Tag not found');
  }

  async addToProduct(productId: number, tagId: number): Promise<ProductTag> {
    return this.productTagRepo.save(
      this.productTagRepo.create({ product: { id: productId } as any, tag: { id: tagId } as any }),
    );
  }

  async removeFromProduct(productId: number, tagId: number): Promise<void> {
    await this.productTagRepo.delete({ product: { id: productId } as any, tag: { id: tagId } as any });
  }

  async getProductTags(productId: number): Promise<ProductTag[]> {
    return this.productTagRepo.find({ where: { product: { id: productId } }, relations: ['tag'] });
  }
}
