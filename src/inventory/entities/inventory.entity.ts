import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  UpdateDateColumn,
  JoinColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';

@Entity('inventory')
export class Inventory {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, (product) => product.inventory, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'product_id' }) // ⭐ একমাত্র FK
  product: Product;

  @Column()
  store_id: number;

  @Column()
  stock: number;

  @Column({ default: 0 })
  reserved_stock: number;

  @Column({ default: 'IN_STOCK' })
  status: string;

  @UpdateDateColumn()
  updated_at: Date;
}
