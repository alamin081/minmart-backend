import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  OneToMany,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { ProductImage } from '../../product-images/entities/product-image.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { Category } from '../../categories/entities/category.entity';
import { Brand } from '../../brands/entities/brand.entity';
import { ProductVariant } from './product-variant.entity';
import { ProductTag } from './product-tag.entity';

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

  // ─── Default Variant (single source of truth for pricing) ──────
  // Replaces the deprecated product-level price/sku/weight fields.
  // All pricing, SKU, and weight data lives on ProductVariant.

  @Index()
  @ManyToOne(() => ProductVariant, { nullable: true, eager: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_variant_id' })
  defaultVariant: ProductVariant;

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

  // ─── Product Highlights ────────────────────────────────

  @Column({ type: 'varchar', length: 255, nullable: true })
  product_type: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  model_name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  fragrance: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  item_form: string;

  @Column({ type: 'text', nullable: true })
  key_features: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  packaging_type: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  material_type_free: string;

  @Column({ type: 'text', nullable: true })
  ingredients: string;

  @Column({ type: 'text', nullable: true })
  usage_instruction: string;

  @Column({ type: 'boolean', default: false, nullable: true })
  is_hypoallergenic: boolean;

  // ─── Specifications ────────────────────────────────────

  @Column({ type: 'varchar', length: 100, nullable: true })
  country_of_origin: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  shelf_life: string;

  // ─── Manufacturer ──────────────────────────────────────

  @Column({ type: 'varchar', length: 255, nullable: true })
  manufacturer_name: string;

  @Column({ type: 'text', nullable: true })
  manufacturer_address: string;

  // ─── Seller & Legal ────────────────────────────────────

  @Column({ type: 'varchar', length: 255, nullable: true })
  seller_name: string;

  @Column({ type: 'text', nullable: true })
  seller_address: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  seller_license_no: string;

  @Column({ type: 'text', nullable: true })
  disclaimer: string;

  @Column({ type: 'text', nullable: true })
  customer_care_details: string;

  // ─── Bangladesh Compliance ─────────────────────────────

  @Column({ type: 'boolean', default: false, nullable: true })
  bsti_approved: boolean;

  @Column({ type: 'boolean', default: false, nullable: true })
  halal_certified: boolean;

  @Column({ type: 'boolean', default: false, nullable: true })
  vat_applicable: boolean;

  @Column({ type: 'boolean', default: false, nullable: true })
  made_in_bangladesh: boolean;

  /**
   * Full-text search vector. Managed by PostgreSQL trigger —
   * auto-updated on INSERT/UPDATE. Never select/set from app code.
   */
  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    nullable: true,
  })
  search_vector: any;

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

  @OneToMany(() => ProductTag, (tag) => tag.product, { cascade: true })
  tags: ProductTag[];

  // ─── Convenience Getters ────────────────────────────────────────
  // These provide backward-compatible access to pricing via the default variant.

  get displayPrice(): number | null {
    return this.defaultVariant?.price ? Number(this.defaultVariant.price) : null;
  }

  get displayDiscountPrice(): number | null {
    return this.defaultVariant?.discount_price ? Number(this.defaultVariant.discount_price) : null;
  }

  get displaySKU(): string | null {
    return this.defaultVariant?.sku || null;
  }

  get displayWeight(): number | null {
    return this.defaultVariant?.weight ? Number(this.defaultVariant.weight) : null;
  }

  get displayCostPrice(): number | null {
    return this.defaultVariant?.cost_price ? Number(this.defaultVariant.cost_price) : null;
  }
}
