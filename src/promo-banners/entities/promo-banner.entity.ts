import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { Collection } from '../../collections/entities/collection.entity';
import { Category } from '../../categories/entities/category.entity';
import { Product } from '../../products/entities/product.entity';
import { User } from '../../users/entities/user.entity';
import { SoftDeletableEntity } from '../../common/entities/soft-deletable.entity';
import { MediaAsset } from '../../storage/entities/media-asset.entity';

/**
 * Placement zones for promo banners on the storefront.
 */
export enum PlacementZone {
  HERO_TOP = 'HERO_TOP',
  HERO_BOTTOM = 'HERO_BOTTOM',
  MID_PAGE = 'MID_PAGE',
  BOTTOM = 'BOTTOM',
  SIDEBAR = 'SIDEBAR',
}

/**
 * Target type determines what the banner links to when clicked.
 */
export enum BannerTargetType {
  COLLECTION = 'collection',
  CATEGORY = 'category',
  PRODUCT = 'product',
  EXTERNAL_URL = 'external_url',
  NONE = 'none',
}

// Partial index over soft-deleted rows, created by migration
// 1725100000000-AddDeletedByAndPartialIndexes. Declared here so the
// schema diff matches the migration instead of proposing to drop it
// once that migration has run. TypeORM's IndexOptions.where reproduces
// the migration's WHERE clause exactly.
@Index('idx_promo_banners_deleted_at', ['deleted_at'], { where: '"deleted_at" IS NOT NULL' })
@Entity('promo_banners')
export class PromoBanner extends SoftDeletableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  // ─── Content ──────────────────────────────────────────────────

  @Column({ type: 'varchar', length: 255, nullable: true })
  heading: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  sub_heading: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  alt_text: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  cta_text: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  cta_color: string | null;

  // ─── Image Storage (via StorageService / MediaAsset) ──────────

  @Column({ type: 'varchar', length: 500, nullable: true })
  image_url: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  mime_type: string | null;

  @Column({ type: 'int', nullable: true })
  file_size: number | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  original_filename: string | null;

  /** Reference to the new MediaAsset record (StorageService) */
  @ManyToOne(() => MediaAsset, { nullable: true, onDelete: 'SET NULL', eager: false })
  @JoinColumn({ name: 'media_asset_id' })
  media_asset: MediaAsset | null;

  @Column({ type: 'int', nullable: true })
  media_asset_id: number | null;

  // ─── Target Linking (decoupled via nullable FKs) ──────────────

  @Index()
  @Column({ type: 'varchar', length: 20, default: BannerTargetType.NONE })
  target_type: BannerTargetType;

  @ManyToOne(() => Collection, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'collection_id' })
  collection: Collection | null;

  @Column({ type: 'int', nullable: true })
  collection_id: number | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category: Category | null;

  @Column({ type: 'int', nullable: true })
  category_id: number | null;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ type: 'int', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  target_url: string | null;

  // ─── Display ──────────────────────────────────────────────────

  @Index()
  @Column({ type: 'varchar', length: 30, default: PlacementZone.HERO_TOP })
  placement_zone: PlacementZone;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @Index()
  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  // ─── Scheduling ───────────────────────────────────────────────

  @Index()
  @Column({ type: 'timestamp', nullable: true })
  start_at: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  end_at: Date | null;

  // ─── Audit ────────────────────────────────────────────────────

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: User | null;

  @Column({ type: 'int', nullable: true })
  created_by: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater: User | null;

  @Column({ type: 'int', nullable: true })
  updated_by: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'deleted_by' })
  deleter: User | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
