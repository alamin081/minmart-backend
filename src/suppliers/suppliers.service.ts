import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, In } from 'typeorm';
import { Supplier } from './entities/supplier.entity';
import { PurchaseOrder } from '../purchase-orders/entities/purchase-order.entity';

@Injectable()
export class SuppliersService {
  constructor(
    @InjectRepository(Supplier) private readonly repo: Repository<Supplier>,
    @InjectRepository(PurchaseOrder) private readonly purchaseOrderRepo: Repository<PurchaseOrder>,
  ) {}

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

  /**
   * Safe delete — prevent if supplier has active (non-terminal) purchase orders.
   */
  async remove(id: number): Promise<void> {
    const supplier = await this.repo.findOne({ where: { id } });
    if (!supplier) throw new NotFoundException('Supplier not found');

    // Check for active (non-terminal) purchase orders
    const activePOs = await this.purchaseOrderRepo.count({
      where: {
        supplier: { id },
        status: Not(In(['CANCELLED', 'RECEIVED'])),
      },
    });

    if (activePOs > 0) {
      throw new ConflictException(
        `Cannot delete supplier: ${activePOs} active purchase order(s) exist`,
      );
    }

    await this.repo.delete(id);
  }
}
