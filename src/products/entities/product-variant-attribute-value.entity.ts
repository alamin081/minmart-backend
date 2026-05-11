import {
  Entity, PrimaryGeneratedColumn, ManyToOne, JoinColumn, Unique,
} from 'typeorm';
import { ProductVariant } from './product-variant.entity';
import { ProductAttributeValue } from './product-attribute-value.entity';

@Entity('product_variant_attribute_values')
@Unique(['variant', 'attribute_value'])
export class ProductVariantAttributeValue {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => ProductVariant, (v) => v.attribute_values, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'variant_id' })
  variant: ProductVariant;

  @ManyToOne(() => ProductAttributeValue, { eager: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'attribute_value_id' })
  attribute_value: ProductAttributeValue;
}
