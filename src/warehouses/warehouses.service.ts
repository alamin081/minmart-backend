import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Warehouse } from './entities/warehouse.entity';

@Injectable()
export class WarehousesService {
  constructor(@InjectRepository(Warehouse) private readonly repo: Repository<Warehouse>) {}

  async create(dto: Partial<Warehouse>): Promise<Warehouse> {
    return this.repo.save(this.repo.create(dto));
  }

  async findAll(): Promise<Warehouse[]> {
    return this.repo.find({ where: { is_active: true }, order: { name: 'ASC' } });
  }

  async findOne(id: number): Promise<Warehouse> {
    const wh = await this.repo.findOne({ where: { id } });
    if (!wh) throw new NotFoundException('Warehouse not found');
    return wh;
  }

  async update(id: number, dto: Partial<Warehouse>): Promise<Warehouse> {
    const wh = await this.findOne(id);
    Object.assign(wh, dto);
    return this.repo.save(wh);
  }
}
