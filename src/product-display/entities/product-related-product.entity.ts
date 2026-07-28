import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';

/**
 * ProductRelatedProduct — Cross-sell / upsell join table.
 *
 * Links two products with a relation_type and sort_order.
 * Rendered as a horizontal product card scroller on the storefront.
 */
@Entity('product_related_products')
@Unique('UQ_product_related', ['product_id', 'related_id', 'relation_type'])
export class ProductRelatedProduct {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'product_id' })
  product_id: number;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'related_id' })
  related: Product;

  @Column({ name: 'related_id' })
  related_id: number;

  @Column({ type: 'varchar', length: 20, default: 'RELATED' })
  relation_type: string; // RelationType enum value

  @Column({ type: 'int', default: 0 })
  sort_order: number;
}
