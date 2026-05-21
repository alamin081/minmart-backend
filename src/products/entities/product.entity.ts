import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ProductImage } from '../../product-images/entities/product-image.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { Category } from '../../categories/entities/category.entity';
import { Brand } from '../../brands/entities/brand.entity';
import { ProductVariant } from './product-variant.entity';

@Entity('products')
export class Product {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Index()
  @Column({ type: 'varchar', length: 255, unique: true, nullable: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  // ─── DEPRECATED (Backward-Compat): Synced from default variant ──────────
  // These fields are kept for backward compatibility with existing APIs.
  // All new code should read pricing/SKU/weight from ProductVariant.
  // Auto-synced from the default variant on create/update.

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  price: number | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  discount_price: number | null;

  @Column({ type: 'varchar', length: 100, unique: true, nullable: true })
  sku: string | null;

  @Column('decimal', { precision: 8, scale: 2, nullable: true })
  weight: number | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  cost_price: number | null;

  // ─── Master Product Fields ──────────────────────────────────────

  @Index()
  @ManyToOne(() => Category, (category) => category.products, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category: Category;

  @Index()
  @ManyToOne(() => Brand, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'brand_id' })
  brand: Brand;

  @Column({ type: 'int', nullable: true })
  tax_id: number;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  @Index()
  status: string;

  @Column({ type: 'boolean', default: false })
  is_featured: boolean;

  @Column('decimal', { precision: 3, scale: 2, default: 0 })
  average_rating: number;

  @Column({ type: 'int', default: 0 })
  total_reviews: number;

  // SEO fields
  @Column({ type: 'varchar', length: 255, nullable: true })
  meta_title: string;

  @Column({ type: 'text', nullable: true })
  meta_description: string;

  @Column({ type: 'text', nullable: true })
  keywords: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn({ nullable: true })
  deleted_at: Date;

  // ─── Relations ──────────────────────────────────────────────────

  @OneToMany(() => ProductImage, (image) => image.product, { cascade: true })
  images: ProductImage[];

  @OneToMany(() => Inventory, (inventory) => inventory.product, { cascade: true })
  inventory: Inventory[];

  @OneToMany(() => ProductVariant, (variant) => variant.product, { cascade: true })
  variants: ProductVariant[];
}
