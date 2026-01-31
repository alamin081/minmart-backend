import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';

@Entity('product_images')
export class ProductImage {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, (product) => product.images, {
    onDelete: 'CASCADE',
  })
  product: Product;

  @Column({ type: 'bytea', nullable: true })
  image_data: Buffer; // 👈 DB storage (NOW)

  @Column({ nullable: true })
  image_url: string; // 👈 Cloud storage (LATER)

  @Column()
  mime_type: string;

  @CreateDateColumn()
  created_at: Date;
}
