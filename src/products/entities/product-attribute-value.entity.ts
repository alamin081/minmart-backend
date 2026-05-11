import {
  Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Index, Unique,
} from 'typeorm';
import { ProductAttribute } from './product-attribute.entity';

@Entity('product_attribute_values')
@Unique(['attribute', 'value'])
export class ProductAttributeValue {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @ManyToOne(() => ProductAttribute, (a) => a.values, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'attribute_id' })
  attribute: ProductAttribute;

  @Column({ type: 'varchar', length: 255 })
  value: string;
}
