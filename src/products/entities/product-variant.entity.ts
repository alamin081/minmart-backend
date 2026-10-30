import {
  Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany,
  JoinColumn, Index, CreateDateColumn, UpdateDateColumn, Check,
} from 'typeorm';
import { Product } from './product.entity';
import { ProductVariantAttributeValue } from './product-variant-attribute-value.entity';
import { UnitType } from '../../common/enums/unit-type.enum';

// Composite index maintained by SearchService.ensureSearchInfrastructure().
// Declared here so the schema diff stops proposing to drop it.
@Index('idx_variants_product_active', ['product', 'is_active'])
@Entity('product_variants')
@Check('"quantity" > 0 OR "quantity" IS NULL')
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
  cost_price: number;

  // ─── DEPRECATED: Use quantity + unit instead ───
  @Column('decimal', { precision: 8, scale: 2, nullable: true })
  weight: number;

  // ─── NEW: Unit System ──────────────────────────────────────────
  // quantity + unit replace the old 'weight' field for proper unit support.
  // e.g., quantity=500, unit='ml' → "500 ML"
  // e.g., quantity=1, unit='kg' → "1 KG"
  // e.g., quantity=6, unit='pc' → "6 Pcs"

  @Column('decimal', { precision: 8, scale: 3, nullable: true })
  quantity: number;

  @Index()
  @Column({
    type: 'enum',
    enum: UnitType,
    nullable: true,
  })
  unit: UnitType;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  compare_at_price: number;
  // ───────────────────────────────────────────────────────────────

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;



  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @OneToMany(() => ProductVariantAttributeValue, (av) => av.variant, { cascade: true, eager: true })
  attribute_values: ProductVariantAttributeValue[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
