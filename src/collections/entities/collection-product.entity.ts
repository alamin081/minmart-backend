import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';
import { Collection } from './collection.entity';
import { Product } from '../../products/entities/product.entity';

@Entity('collection_products')
@Unique('unique_collection_product', ['collection', 'product'])
export class CollectionProduct {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Collection, (c) => c.collection_products, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'collection_id' })
  @Index('idx_collection_products_collection')
  collection: Collection;

  @ManyToOne(() => Product, { onDelete: 'CASCADE', eager: true })
  @JoinColumn({ name: 'product_id' })
  @Index('idx_collection_products_product')
  product: Product;

  @Column({ type: 'int', default: 0 })
  display_order: number;

  @CreateDateColumn()
  added_at: Date;
}
