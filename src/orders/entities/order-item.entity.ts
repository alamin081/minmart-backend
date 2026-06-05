import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Order } from './order.entity';
import { Product } from '../../products/entities/product.entity';
import { ProductVariant } from '../../products/entities/product-variant.entity';
import { VariantAttributeSnapshot } from '../interfaces/order-item-snapshot.interface';

@Entity('order_items')
export class OrderItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Order, (order) => order.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  @Index()
  order: Order;

  // ─── FK References (kept for analytics, NOT relied on for display) ──────
  // These may become NULL if product/variant is deleted.
  // All display data comes from the snapshot fields below.

  @ManyToOne(() => Product, { eager: true, onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'product_id' })
  @Index()
  product: Product;

  @ManyToOne(() => ProductVariant, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'variant_id' })
  @Index()
  variant: ProductVariant;

  // ═══════════════════════════════════════════════════════════════════════════
  // SNAPSHOT FIELDS — Immutable after order creation
  // These are the ONLY fields used for display, invoices, and order history.
  // Even if the product/variant is deleted, these remain intact.
  // ═══════════════════════════════════════════════════════════════════════════

  // ─── Product Snapshot ──────────────────────────────────────────
  @Column({ type: 'varchar', length: 255 })
  product_name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  product_slug: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  product_image_url: string;

  // ─── Variant Snapshot ──────────────────────────────────────────
  @Column({ type: 'varchar', length: 150, nullable: true })
  variant_name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  variant_sku: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  variant_unit: string;

  @Column('decimal', { precision: 8, scale: 3, nullable: true })
  variant_quantity: number;

  @Column({ type: 'jsonb', nullable: true, default: '[]' })
  variant_attributes: VariantAttributeSnapshot[];

  // ─── Pricing Snapshot ──────────────────────────────────────────
  @Column({ type: 'int' })
  quantity: number;

  @Column('decimal', { precision: 10, scale: 2 })
  unit_price: number;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  compare_at_price: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0 })
  discount_applied: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0 })
  tax_amount: number;

  @Column('decimal', { precision: 12, scale: 2 })
  total_price: number;
}
