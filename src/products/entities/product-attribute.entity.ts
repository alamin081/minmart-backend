import {
  Entity, PrimaryGeneratedColumn, Column, OneToMany, CreateDateColumn,
} from 'typeorm';
import { ProductAttributeValue } from './product-attribute-value.entity';

@Entity('product_attributes')
export class ProductAttribute {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 100, unique: true })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  display_name: string;

  @OneToMany(() => ProductAttributeValue, (v) => v.attribute, { cascade: true })
  values: ProductAttributeValue[];

  @CreateDateColumn()
  created_at: Date;
}
