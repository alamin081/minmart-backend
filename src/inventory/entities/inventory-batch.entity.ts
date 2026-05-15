import {
  Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn,
  Index, CreateDateColumn, UpdateDateColumn,
} from 'typeorm';
import { ProductVariant } from '../../products/entities/product-variant.entity';
import { Warehouse } from '../../warehouses/entities/warehouse.entity';
import { Supplier } from '../../suppliers/entities/supplier.entity';
import { PurchaseOrder } from '../../purchase-orders/entities/purchase-order.entity';

/**
 * INVENTORY BATCH — Full traceability for every stock inflow.
 *
 * Every unit of stock belongs to a batch.
 * Every batch traces back to a supplier + purchase order.
 * FIFO: Oldest batch (by created_at) is consumed first.
 */
@Entity('inventory_batches')
export class InventoryBatch {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => ProductVariant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'variant_id' })
  variant: ProductVariant;

  @Index()
  @ManyToOne(() => Warehouse, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'warehouse_id' })
  warehouse: Warehouse;

  @Index()
  @ManyToOne(() => Supplier, { nullable: true })
  @JoinColumn({ name: 'supplier_id' })
  supplier: Supplier;

  @ManyToOne(() => PurchaseOrder, { nullable: true })
  @JoinColumn({ name: 'purchase_order_id' })
  purchase_order: PurchaseOrder;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100, unique: true })
  batch_number: string;

  @Column({ type: 'int' })
  quantity_received: number;

  @Column({ type: 'int' })
  quantity_remaining: number;

  @Column({ type: 'date', nullable: true })
  expiry_date: Date;

  @Column({ type: 'date', nullable: true })
  manufacturing_date: Date;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: string; // ACTIVE, EXPIRED, DEPLETED

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
