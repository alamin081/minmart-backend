import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
  JoinColumn,
  Index,
  Unique,
  VersionColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { ProductVariant } from '../../products/entities/product-variant.entity';
import { Warehouse } from '../../warehouses/entities/warehouse.entity';

/**
 * WAREHOUSE STOCK — The core inventory engine.
 *
 * Each row = stock for ONE variant in ONE warehouse.
 * Stock is ONLY tracked at variant + warehouse level.
 * Product-level stock is computed by aggregating across variants.
 *
 * Concurrency safety:
 * - @VersionColumn for optimistic locking
 * - SELECT ... FOR UPDATE for pessimistic locking in transactions
 */
@Entity('warehouse_stock')
@Unique(['variant', 'warehouse']) // One row per variant per warehouse
@Index(['variant', 'warehouse'])
export class WarehouseStock {
  @PrimaryGeneratedColumn()
  id: number;

  // ─── DEPRECATED: Legacy product FK (backward compat) ────────
  @Index()
  @ManyToOne(() => Product, (product) => product.inventory, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  // ─── PRIMARY: Variant-based inventory ───────────────────────
  @Index()
  @ManyToOne(() => ProductVariant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'variant_id' })
  variant: ProductVariant;

  // ─── Warehouse binding ──────────────────────────────────────
  @Index()
  @ManyToOne(() => Warehouse, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'warehouse_id' })
  warehouse: Warehouse;

  @Column({ default: 1 })
  store_id: number; // KEPT for backward compat

  @Column({ type: 'int', default: 0 })
  stock: number;

  @Column({ type: 'int', default: 0 })
  reserved_stock: number;

  @Column({ type: 'int', default: 10 })
  low_stock_threshold: number;

  @Column({ type: 'varchar', length: 20, default: 'IN_STOCK' })
  status: string;

  // Optimistic locking — prevents concurrent writes from overwriting
  @VersionColumn()
  version: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

// Backward-compat alias — existing code imports { Inventory }
export { WarehouseStock as Inventory };
