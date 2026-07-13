import {
  Injectable, NotFoundException, BadRequestException, Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { PurchaseOrderItem } from './entities/purchase-order-item.entity';
import { InventoryBatch } from '../inventory/entities/inventory-batch.entity';
import { WarehouseStock } from '../inventory/entities/inventory.entity';
import { StockMovement } from '../inventory/entities/stock-movement.entity';

// Valid PO status transitions
const PO_STATUS_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'CANCELLED'],
  APPROVED: ['ORDERED', 'CANCELLED'],
  ORDERED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: [],
  CANCELLED: [],
};

@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem)
    private readonly poItemRepo: Repository<PurchaseOrderItem>,
    @InjectRepository(InventoryBatch)
    private readonly batchRepo: Repository<InventoryBatch>,
    @InjectRepository(WarehouseStock)
    private readonly stockRepo: Repository<WarehouseStock>,
    @InjectRepository(StockMovement)
    private readonly movementRepo: Repository<StockMovement>,
    private readonly dataSource: DataSource,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CREATE PURCHASE ORDER
  // ═══════════════════════════════════════════════════════════════

  async create(userId: number, dto: any): Promise<PurchaseOrder> {
    const poNumber = `PO-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const items = (dto.items || []).map((item: any) => ({
      variant: { id: item.variant_id },
      quantity: item.quantity,
      unit_cost: item.unit_cost,
      total_cost: item.quantity * item.unit_cost,
      received_quantity: 0,
    }));
    const totalAmount = items.reduce((sum: number, i: any) => sum + i.total_cost, 0);

    const po = this.poRepo.create({
      po_number: poNumber,
      supplier: { id: dto.supplier_id } as any,
      warehouse: dto.warehouse_id ? { id: dto.warehouse_id } as any : undefined,
      status: 'DRAFT',
      total_amount: totalAmount,
      notes: dto.notes,
      created_by: { id: userId } as any,
      items,
    });

    const saved = await this.poRepo.save(po);
    this.logger.log(`PO ${poNumber} created by user ${userId}`);
    return this.findOne(saved.id);
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY
  // ═══════════════════════════════════════════════════════════════

  async findAll(): Promise<PurchaseOrder[]> {
    return this.poRepo.find({
      relations: ['supplier', 'warehouse', 'items', 'items.variant', 'created_by', 'approved_by'],
      order: { created_at: 'DESC' },
    });
  }

  async findOne(id: number): Promise<PurchaseOrder> {
    const po = await this.poRepo.findOne({
      where: { id },
      relations: ['supplier', 'warehouse', 'items', 'items.variant', 'created_by', 'approved_by'],
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    return po;
  }

  // ═══════════════════════════════════════════════════════════════
  // STATUS TRANSITIONS
  // ═══════════════════════════════════════════════════════════════

  async updateStatus(id: number, status: string, userId?: number): Promise<PurchaseOrder> {
    const po = await this.findOne(id);
    this.validateTransition(po.status, status);

    po.status = status;
    if (status === 'ORDERED') po.ordered_at = new Date();
    if (status === 'APPROVED') {
      po.approved_at = new Date();
      po.approved_by = userId ? { id: userId } as any : undefined;
    }

    await this.poRepo.save(po);
    this.logger.log(`PO ${po.po_number} status → ${status}`);
    return this.findOne(id);
  }

  // ═══════════════════════════════════════════════════════════════
  // RECEIVE STOCK — The critical operation
  // Creates batches + updates warehouse_stock + logs audit
  // ═══════════════════════════════════════════════════════════════

  async receiveStock(
    poId: number,
    receivingData: {
      items: Array<{
        po_item_id: number;
        received_quantity: number;
        batch_number?: string;
        expiry_date?: string;
        manufacturing_date?: string;
      }>;
    },
    userId?: number,
  ): Promise<PurchaseOrder> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const po = await queryRunner.manager.findOne(PurchaseOrder, {
        where: { id: poId },
        relations: ['supplier', 'warehouse', 'items', 'items.variant', 'items.variant.product'],
      });

      if (!po) throw new NotFoundException('Purchase order not found');

      // Must be APPROVED or ORDERED or PARTIALLY_RECEIVED to receive
      if (!['APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        throw new BadRequestException(`Cannot receive stock for PO in ${po.status} status. Must be APPROVED/ORDERED first.`);
      }

      if (!po.warehouse) {
        throw new BadRequestException('PO has no warehouse assigned. Set warehouse_id before receiving.');
      }

      let allFullyReceived = true;

      for (const receiveItem of receivingData.items) {
        // Find the PO item
        const poItem = po.items.find(i => i.id === receiveItem.po_item_id);
        if (!poItem) throw new NotFoundException(`PO item ${receiveItem.po_item_id} not found`);

        const qty = receiveItem.received_quantity;
        if (qty <= 0) continue;

        const totalReceived = poItem.received_quantity + qty;
        if (totalReceived > poItem.quantity) {
          throw new BadRequestException(
            `Receiving ${qty} for item ${poItem.id} would exceed ordered quantity (${poItem.quantity}). Already received: ${poItem.received_quantity}`,
          );
        }

        // 1. Update PO item received quantity
        poItem.received_quantity = totalReceived;
        await queryRunner.manager.save(PurchaseOrderItem, poItem);

        // 2. Create inventory batch
        const batchNumber = receiveItem.batch_number || this.generateBatchNumber(po.po_number, poItem.id);
        const batch = queryRunner.manager.create(InventoryBatch, {
          variant: poItem.variant,
          warehouse: po.warehouse,
          supplier: po.supplier,
          purchase_order: po,
          batch_number: batchNumber,
          quantity_received: qty,
          quantity_remaining: qty,
          expiry_date: receiveItem.expiry_date ? new Date(receiveItem.expiry_date) : undefined,
          manufacturing_date: receiveItem.manufacturing_date ? new Date(receiveItem.manufacturing_date) : undefined,
          status: 'ACTIVE',
        });
        await queryRunner.manager.save(InventoryBatch, batch);

        // 3. Update warehouse_stock (Phase 2 system)
        let stock = await queryRunner.manager
          .createQueryBuilder(WarehouseStock, 'ws')
          .setLock('pessimistic_write')
          .where('ws.variant_id = :vid AND ws.warehouse_id = :wid', {
            vid: poItem.variant.id,
            wid: po.warehouse.id,
          })
          .getOne();

        const stockBefore = stock?.stock ?? 0;

        if (!stock) {
          stock = queryRunner.manager.create(WarehouseStock, {
            variant: poItem.variant,
            warehouse: po.warehouse,
            product: poItem.variant.product ? poItem.variant.product : undefined,
            stock: qty,
            reserved_stock: 0,
            low_stock_threshold: 10,
            status: 'IN_STOCK',
          });
        } else {
          stock.stock += qty;
          const available = stock.stock - stock.reserved_stock;
          stock.status = available <= 0 ? 'OUT_OF_STOCK' : available <= stock.low_stock_threshold ? 'LOW_STOCK' : 'IN_STOCK';
        }

        await queryRunner.manager.save(WarehouseStock, stock);

        // 4. Audit log
        const movement = queryRunner.manager.create(StockMovement, {
          variant: poItem.variant,
          warehouse: po.warehouse,
          type: 'PURCHASE',
          quantity: qty,
          stock_before: stockBefore,
          stock_after: stock.stock,
          reserved_before: stock.reserved_stock,
          reserved_after: stock.reserved_stock,
          reference_type: 'purchase_order',
          reference_id: po.id,
          notes: `Batch ${batchNumber} from PO ${po.po_number}`,
          created_by: userId ? { id: userId } as any : undefined,
        });
        await queryRunner.manager.save(StockMovement, movement);

        this.logger.log(`Received ${qty} of variant ${poItem.variant.id} → batch ${batchNumber}`);

        // Check if this item is fully received
        if (poItem.received_quantity < poItem.quantity) {
          allFullyReceived = false;
        }
      }

      // Check items not in this receiving batch
      for (const item of po.items) {
        if (!receivingData.items.find(r => r.po_item_id === item.id)) {
          if (item.received_quantity < item.quantity) {
            allFullyReceived = false;
          }
        }
      }

      // Update PO status
      if (allFullyReceived) {
        po.status = 'RECEIVED';
        po.received_at = new Date();
      } else {
        po.status = 'PARTIALLY_RECEIVED';
      }
      await queryRunner.manager.save(PurchaseOrder, po);

      await queryRunner.commitTransaction();
      this.logger.log(`PO ${po.po_number} stock received. Status: ${po.status}`);
      return this.findOne(poId);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════

  private validateTransition(from: string, to: string): void {
    const valid = PO_STATUS_TRANSITIONS[from];
    if (!valid || !valid.includes(to)) {
      throw new BadRequestException(
        `Cannot transition PO from ${from} to ${to}. Valid: ${(valid || []).join(', ')}`,
      );
    }
  }

  private generateBatchNumber(poNumber: string, itemId: number): string {
    const ts = Date.now().toString(36).toUpperCase().slice(-4);
    return `${poNumber}-B${itemId}-${ts}`;
  }
}
