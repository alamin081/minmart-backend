import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Brand } from './entities/brand.entity';

@Injectable()
export class BrandsService {
  constructor(
    @InjectRepository(Brand)
    private readonly brandRepo: Repository<Brand>,
  ) {}

  async create(dto: Partial<Brand>): Promise<Brand> {
    const name = dto.name || 'brand';
    const slug = dto.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const brand = this.brandRepo.create({ ...dto, slug });
    return this.brandRepo.save(brand);
  }

  async findAll(): Promise<Brand[]> {
    return this.brandRepo.find({ where: { is_active: true }, order: { name: 'ASC' } });
  }

  async findOne(id: number): Promise<Brand> {
    const brand = await this.brandRepo.findOne({ where: { id } });
    if (!brand) throw new NotFoundException('Brand not found');
    return brand;
  }

  async update(id: number, dto: Partial<Brand>): Promise<Brand> {
    const brand = await this.findOne(id);
    Object.assign(brand, dto);
    return this.brandRepo.save(brand);
  }

  async remove(id: number): Promise<void> {
    const result = await this.brandRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('Brand not found');
  }
}
