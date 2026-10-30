import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  OneToMany,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { ProductImage } from '../../product-images/entities/product-image.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { Category } from '../../categories/entities/category.entity';
import { Brand } from '../../brands/entities/brand.entity';
import { ProductVariant } from './product-variant.entity';
import { ProductTag } from './product-tag.entity';
import { SoftDeletableEntity } from '../../common/entities/soft-deletable.entity';

// Composite index maintained by SearchService.ensureSearchInfrastructure()
// and declared here so TypeORM's schema diff recognises it instead of
// proposing to drop it. Plain btree, so the decorator reproduces the
// database definition exactly.
// Partial index over soft-deleted rows, created by migration
// 1725100000000-AddDeletedByAndPartialIndexes. Declared here so the
// schema diff matches the migration instead of proposing to drop it
// once that migration has run. TypeORM's IndexOptions.where reproduces
// the migration's WHERE clause exactly.
@Index('idx_products_deleted_at', ['deleted_at'], { where: '"deleted_at" IS NOT NULL' })
@Index('idx_products_status_featured', ['status', 'is_featured'])
@Entity('products')
export class Product extends SoftDeletableEntity {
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

  // ─── Pricing lives entirely on ProductVariant ──────────────────
  // Product is master info only. No default variant reference.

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

  // ─── Relations ──────────────────────────────────────────────────

  @OneToMany(() => ProductImage, (image) => image.product, { cascade: true })
  images: ProductImage[];

  @OneToMany(() => Inventory, (inventory) => inventory.product, { cascade: true })
  inventory: Inventory[];

  @OneToMany(() => ProductVariant, (variant) => variant.product, { cascade: true })
  variants: ProductVariant[];

  @OneToMany(() => ProductTag, (tag) => tag.product, { cascade: true })
  tags: ProductTag[];


}
