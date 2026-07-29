import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { ProductTypeTemplate } from './product-type-template.entity';

/**
 * ProductDisplayConfig — Per-product display override.
 *
 * If is_custom = true, the product uses a fully independent layout (ignores templates).
 * If is_custom = false, the fields here are merged on top of the resolved template.
 * One-to-one with products (unique product_id constraint).
 */
@Entity('product_display_configs')
export class ProductDisplayConfig {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'product_id' })
  product_id: number;

  @ManyToOne(() => ProductTypeTemplate, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'template_id' })
  template: ProductTypeTemplate;

  @Column({ name: 'template_id', nullable: true })
  template_id: number | null;

  /**
   * true = fully custom layout, ignores template entirely.
   * false = partial override, merged on top of template defaults.
   */
  @Column({ type: 'boolean', default: false })
  is_custom: boolean;

  /**
   * @deprecated Derive visibility from layout_config.sections instead.
   * Deprecated: derive visibility from layout_config.sections instead.
   * Retained for backward compatibility — will be dropped in a future migration.
   *
   * Override visible_fields — merged with template's when is_custom = false
   */
  @Column({ type: 'jsonb', nullable: true })
  visible_fields: Record<string, boolean> | null;

  /** Override layout_config — replaces template's when present */
  @Column({ type: 'jsonb', nullable: true })
  layout_config: Record<string, any> | null;

  /** Override card_config — merged with template's when is_custom = false */
  @Column({ type: 'jsonb', nullable: true })
  card_config: Record<string, any> | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
