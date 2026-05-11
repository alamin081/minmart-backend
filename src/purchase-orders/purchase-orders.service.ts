import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PurchaseOrder } from './entities/purchase-order.entity';

@Injectable()
export class PurchaseOrdersService {
  constructor(@InjectRepository(PurchaseOrder) private readonly repo: Repository<PurchaseOrder>) {}

  async create(userId: number, dto: any): Promise<PurchaseOrder> {
    const poNumber = `PO-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const items = (dto.items || []).map((item: any) => ({
      variant: { id: item.variant_id },
      quantity: item.quantity,
      unit_cost: item.unit_cost,
      total_cost: item.quantity * item.unit_cost,
    }));
    const totalAmount = items.reduce((sum: number, i: any) => sum + i.total_cost, 0);
    const po = this.repo.create({
      po_number: poNumber,
      supplier: { id: dto.supplier_id } as any,
      status: 'DRAFT',
      total_amount: totalAmount,
      notes: dto.notes,
      created_by: { id: userId } as any,
      items,
    });
    return this.repo.save(po);
  }

  async findAll(): Promise<PurchaseOrder[]> {
    return this.repo.find({ relations: ['supplier', 'items', 'items.variant'], order: { created_at: 'DESC' } });
  }

  async findOne(id: number): Promise<PurchaseOrder> {
    const po = await this.repo.findOne({ where: { id }, relations: ['supplier', 'items', 'items.variant', 'created_by'] });
    if (!po) throw new NotFoundException('Purchase order not found');
    return po;
  }

  async updateStatus(id: number, status: string): Promise<PurchaseOrder> {
    const po = await this.findOne(id);
    po.status = status;
    if (status === 'ORDERED') po.ordered_at = new Date();
    if (status === 'RECEIVED') po.received_at = new Date();
    return this.repo.save(po);
  }
}
