import { Injectable, NotFoundException, ConflictException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Warehouse } from './entities/warehouse.entity';
import { Inventory } from '../inventory/entities/inventory.entity';
import { InventoryBatch } from '../inventory/entities/inventory-batch.entity';

@Injectable()
export class WarehousesService {
  private readonly logger = new Logger(WarehousesService.name);

  constructor(
    @InjectRepository(Warehouse) private readonly repo: Repository<Warehouse>,
    @InjectRepository(Inventory) private readonly stockRepo: Repository<Inventory>,
    @InjectRepository(InventoryBatch) private readonly batchRepo: Repository<InventoryBatch>,
  ) {}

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

  /**
   * Safe delete — prevent if warehouse has non-zero stock or active batches.
   * This is a service-level guard to avoid destroying audit trail data
   * (DB-level CASCADE on warehouse_stock / inventory_batches remains unchanged).
   */
  async remove(id: number): Promise<void> {
    const wh = await this.findOne(id);

    // Check for any non-zero stock in this warehouse
    const nonZeroStock = await this.stockRepo
      .createQueryBuilder('ws')
      .where('ws.warehouse_id = :warehouseId', { warehouseId: id })
      .andWhere('(ws.stock > 0 OR ws.reserved_stock > 0)')
      .getCount();

    if (nonZeroStock > 0) {
      throw new ConflictException(
        `Cannot delete warehouse "${wh.name}": ${nonZeroStock} product(s) still have non-zero stock. Please transfer or zero out stock first.`,
      );
    }

    // Check for active inventory batches
    const activeBatches = await this.batchRepo
      .createQueryBuilder('ib')
      .where('ib.warehouse_id = :warehouseId', { warehouseId: id })
      .andWhere("ib.status = 'ACTIVE'")
      .getCount();

    if (activeBatches > 0) {
      throw new ConflictException(
        `Cannot delete warehouse "${wh.name}": ${activeBatches} active inventory batch(es) remain. Please deplete or expire batches first.`,
      );
    }

    await this.repo.delete(id);
    this.logger.log(`Warehouse "${wh.name}" (ID: ${id}) deleted`);
  }
}
