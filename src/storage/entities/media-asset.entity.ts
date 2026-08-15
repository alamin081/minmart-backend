import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/**
 * Tracks every file uploaded through StorageService.
 * Business modules reference media_assets by ID instead of
 * storing image_data/image_url directly in their own tables.
 */
@Entity('media_assets')
@Index('IDX_media_asset_owner', ['owner_type', 'owner_id'])
export class MediaAsset {
  @PrimaryGeneratedColumn()
  id: number;

  /** Which storage provider holds the file (e.g. 'DATABASE', 'S3', 'MINIO', 'R2') */
  @Column({ type: 'varchar', length: 50 })
  provider: string;

  /** Unique key within the provider's namespace */
  @Column({ type: 'varchar', length: 500 })
  object_key: string;

  /** Public or internal URL to access the file */
  @Column({ type: 'varchar', length: 1000 })
  url: string;

  @Column({ type: 'varchar', length: 100 })
  mime_type: string;

  @Column({ type: 'int' })
  size: number;

  /** Polymorphic owner type (e.g. 'product', 'category', 'collection', 'promo_banner') */
  @Column({ type: 'varchar', length: 50 })
  owner_type: string;

  /** ID of the owning entity */
  @Column({ type: 'int' })
  owner_id: number;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
