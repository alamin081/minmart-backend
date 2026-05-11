import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Supplier } from './entities/supplier.entity';

@Injectable()
export class SuppliersService {
  constructor(@InjectRepository(Supplier) private readonly repo: Repository<Supplier>) {}

  async create(dto: Partial<Supplier>): Promise<Supplier> { return this.repo.save(this.repo.create(dto)); }
  async findAll(): Promise<Supplier[]> { return this.repo.find({ where: { is_active: true }, order: { name: 'ASC' } }); }
  async findOne(id: number): Promise<Supplier> {
    const s = await this.repo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Supplier not found');
    return s;
  }
  async update(id: number, dto: Partial<Supplier>): Promise<Supplier> {
    const s = await this.findOne(id);
    Object.assign(s, dto);
    return this.repo.save(s);
  }
  async remove(id: number): Promise<void> {
    const r = await this.repo.delete(id);
    if (r.affected === 0) throw new NotFoundException('Supplier not found');
  }
}
