import {
  Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany,
  JoinColumn, Index, CreateDateColumn, UpdateDateColumn,
} from 'typeorm';
import { Product } from './product.entity';
import { ProductVariantAttributeValue } from './product-variant-attribute-value.entity';

@Entity('product_variants')
export class ProductVariant {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => Product, (p) => p.variants, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  // ─── NEW: Human-readable variant name (e.g., "1 KG", "5 KG", "Premium Pack") ───
  @Column({ type: 'varchar', length: 150, nullable: true })
  name: string;

  @Index()
  @Column({ type: 'varchar', length: 100, unique: true })
  sku: string;

  @Column({ type: 'varchar', length: 100, unique: true, nullable: true })
  barcode: string;

  @Column('decimal', { precision: 10, scale: 2 })
  price: number;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  discount_price: number;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  cost_price: number;

  @Column('decimal', { precision: 8, scale: 2, nullable: true })
  weight: number;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'boolean', default: false })
  is_default: boolean;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @OneToMany(() => ProductVariantAttributeValue, (av) => av.variant, { cascade: true, eager: true })
  attribute_values: ProductVariantAttributeValue[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
