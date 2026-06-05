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
import { Product } from './product.entity';

@Entity('product_tags')
@Unique('unique_product_tag', ['product', 'tag'])
export class ProductTag {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, (product) => product.tags, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  @Index('idx_product_tags_product')
  product: Product;

  @Index('idx_product_tags_tag')
  @Column({ type: 'varchar', length: 50 })
  tag: string;

  @CreateDateColumn()
  created_at: Date;
}
