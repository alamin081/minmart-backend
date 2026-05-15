import {
  Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Index, CreateDateColumn,
} from 'typeorm';
import { ProductVariant } from '../../products/entities/product-variant.entity';
import { Warehouse } from '../../warehouses/entities/warehouse.entity';
import { User } from '../../users/entities/user.entity';

/**
 * STOCK MOVEMENT — Full audit trail for every inventory change.
 *
 * Every stock operation (restock, reserve, confirm, release, adjustment)
 * creates an immutable audit record with before/after values.
 */
@Entity('stock_movements')
export class StockMovement {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => ProductVariant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'variant_id' })
  variant: ProductVariant;

  @Index()
  @ManyToOne(() => Warehouse, { nullable: true })
  @JoinColumn({ name: 'warehouse_id' })
  warehouse: Warehouse;

  @Index()
  @Column({ type: 'varchar', length: 20 })
  type: string; // RESTOCK, RESERVE, CONFIRM, RELEASE, ADJUSTMENT, DAMAGE, RETURN

  @Column({ type: 'int' })
  quantity: number;

  // ─── Audit: before/after snapshot ───────────────────────────
  @Column({ type: 'int', nullable: true })
  stock_before: number;

  @Column({ type: 'int', nullable: true })
  stock_after: number;

  @Column({ type: 'int', nullable: true })
  reserved_before: number;

  @Column({ type: 'int', nullable: true })
  reserved_after: number;

  // ─── Reference tracking ─────────────────────────────────────
  @Column({ type: 'varchar', length: 50, nullable: true })
  reference_type: string; // order, purchase_order, manual

  @Column({ type: 'int', nullable: true })
  reference_id: number;

  @Column({ type: 'text', nullable: true })
  notes: string;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  created_by: User;

  @CreateDateColumn()
  created_at: Date;
}
