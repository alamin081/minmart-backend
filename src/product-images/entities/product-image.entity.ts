import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';

// @Entity('product_images')
// export class ProductImage {
//   @PrimaryGeneratedColumn()
//   id: number;

//   @Column()
//   product_id: number;

//   @Column({ type: 'bytea', nullable: true })
//   image_data: Buffer;

//   @Column({ nullable: true })
//   image_url: string;

//   @Column({ default: 'DB' })
//   storage_type: string; // DB or CLOUD

//   @Column()
//   mime_type: string;

//   @CreateDateColumn()
//   created_at: Date;

//   @ManyToOne(() => Product, (product) => product.images, {
//     onDelete: 'CASCADE',
//   })
//   product: Product;
// }

@Entity('product_images')
export class ProductImage {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, (product) => product.images, {
    onDelete: 'CASCADE',
  })
  product: Product;

  @Column()
  image_url: string;

  @Column()
  mime_type: string;

  @CreateDateColumn()
  created_at: Date;
}
