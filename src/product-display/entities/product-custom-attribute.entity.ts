import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Unique,
  Index,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';

/**
 * ProductCustomAttribute — Arbitrary key-value fields per product.
 *
 * These don't exist as columns on the Product entity. They are added
 * through the display manager's "Add Custom Field" feature.
 * Covers: nutrition_facts, warranty_details, video_url, etc.
 */
@Entity('product_custom_attributes')
@Unique('UQ_product_custom_attr_key', ['product_id', 'field_key'])
export class ProductCustomAttribute {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'product_id' })
  product_id: number;

  @Column({ type: 'varchar', length: 100 })
  field_key: string;

  @Column({ type: 'varchar', length: 150 })
  label: string;

  @Column({ type: 'varchar', length: 30 })
  data_type: string; // FieldDataType enum value

  /** Stored as text — JSON-stringified for KEY_VALUE_LIST, plain text for others */
  @Column({ type: 'text', nullable: true })
  value: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
