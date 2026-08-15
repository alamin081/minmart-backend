import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { Category } from './category.entity';
import { MediaAsset } from '../../storage/entities/media-asset.entity';

@Entity('category_images')
@Index('IDX_category_image_type', ['category', 'imageType'], { unique: true })
export class CategoryImage {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Category, (category) => category.images, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'category_id' })
  category: Category;

  @Column({ name: 'image_type' })
  imageType: string; // 'icon' | 'thumbnail' | 'cover_banner' | 'mobile_banner'


  @Column({ name: 'image_url', length: 500, nullable: true })
  imageUrl: string;

  @Column({ name: 'mime_type', length: 100, default: 'image/jpeg' })
  mimeType: string;

  @Column({ name: 'file_size', type: 'integer', default: 0 })
  fileSize: number;

  /** Reference to the new MediaAsset record (StorageService) */
  @ManyToOne(() => MediaAsset, { nullable: true, onDelete: 'SET NULL', eager: false })
  @JoinColumn({ name: 'media_asset_id' })
  mediaAsset: MediaAsset;

  @Column({ name: 'media_asset_id', type: 'integer', nullable: true })
  mediaAssetId: number;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
