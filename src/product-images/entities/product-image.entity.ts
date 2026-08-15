import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { ProductVariant } from '../../products/entities/product-variant.entity';
import { MediaAsset } from '../../storage/entities/media-asset.entity';

@Entity('product_images')
export class ProductImage {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, (product) => product.images, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  // NEW: variant-level images
  @Index()
  @ManyToOne(() => ProductVariant, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'variant_id' })
  variant: ProductVariant;


  @Column({ nullable: true })
  image_url: string; // Legacy — now populated from MediaAsset.url

  /** Reference to the new MediaAsset record (StorageService) */
  @ManyToOne(() => MediaAsset, { nullable: true, onDelete: 'SET NULL', eager: false })
  @JoinColumn({ name: 'media_asset_id' })
  media_asset: MediaAsset;

  @Column({ type: 'int', nullable: true })
  media_asset_id: number;

  @Column()
  mime_type: string;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @Column({ type: 'varchar', length: 255, nullable: true })
  alt_text: string;

  @CreateDateColumn()
  created_at: Date;
}
