import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { SoftDeletableEntity } from '../../common/entities/soft-deletable.entity';

// Partial index over soft-deleted rows, created by migration
// 1725100000000-AddDeletedByAndPartialIndexes. Declared here so the
// schema diff matches the migration instead of proposing to drop it
// once that migration has run. TypeORM's IndexOptions.where reproduces
// the migration's WHERE clause exactly.
@Index('idx_categories_deleted_at', ['deleted_at'], { where: '"deleted_at" IS NOT NULL' })
@Entity('categories')
@Index('IDX_categories_parent_slug', ['parent', 'slug'], { unique: true })
export class Category extends SoftDeletableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  // Slug: unique within the same parent (sibling-level uniqueness)
  // Enforced by composite unique index IDX_categories_parent_slug
  @Index()
  @Column({ type: 'varchar', length: 100 })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  // ═══════════════════════════════════════════════════════════════
  // HIERARCHY — Materialized Path Pattern
  // ═══════════════════════════════════════════════════════════════

  // Self-referencing parent-child hierarchy
  @ManyToOne(() => Category, (category) => category.children, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'parent_id' })
  @Index()
  parent: Category;

  @OneToMany(() => Category, (category) => category.parent)
  children: Category[];

  /**
   * Depth level in the hierarchy tree.
   * Root categories = 1, their children = 2, etc.
   * Auto-calculated by CategoriesService on create/update.
   */
  @Index()
  @Column({ type: 'int', default: 1 })
  level: number;

  /**
   * Materialized path: full slug chain from root to this category.
   * e.g., "fruits-vegetables/fresh-fruits/seasonal"
   * Auto-calculated by CategoriesService on create/update.
   * Used for breadcrumbs and efficient ancestor queries.
   */
  @Index()
  @Column({ type: 'varchar', length: 500, nullable: true })
  path: string;

  // ═══════════════════════════════════════════════════════════════
  // UI CUSTOMIZATION
  // ═══════════════════════════════════════════════════════════════

  /** Icon URL or icon name (e.g., Lucide icon: "apple", or URL) */
  @Column({ type: 'varchar', length: 255, nullable: true })
  icon: string;

  /** Hex color for UI theming (e.g., "#4CAF50") */
  @Column({ type: 'varchar', length: 20, nullable: true })
  theme_color: string;

  // ═══════════════════════════════════════════════════════════════
  // VISIBILITY FLAGS
  // ═══════════════════════════════════════════════════════════════

  /** Featured category flag — used for promotional display */
  @Index()
  @Column({ type: 'boolean', default: false })
  is_featured: boolean;

  /** Show on the homepage (e.g., "Shop by Category" section) */
  @Index()
  @Column({ type: 'boolean', default: false })
  show_in_homepage: boolean;

  /** Show in the main navigation menu */
  @Index()
  @Column({ type: 'boolean', default: true })
  show_in_menu: boolean;

  // ═══════════════════════════════════════════════════════════════
  // SEO
  // ═══════════════════════════════════════════════════════════════

  @Column({ type: 'varchar', length: 255, nullable: true })
  seo_title: string;

  @Column({ type: 'text', nullable: true })
  seo_description: string;

  @Column({ type: 'text', nullable: true })
  seo_keywords: string;

  // ═══════════════════════════════════════════════════════════════
  // FLEXIBLE METADATA
  // ═══════════════════════════════════════════════════════════════

  /** Flexible JSONB for additional data without schema changes */
  @Column({ type: 'jsonb', nullable: true, default: '{}' })
  metadata: Record<string, any>;

  // ═══════════════════════════════════════════════════════════════
  // RELATIONS & TIMESTAMPS
  // ═══════════════════════════════════════════════════════════════

  @OneToMany(() => Product, (product) => product.category)
  products: Product[];

  @OneToMany('CategoryImage', 'category', { cascade: true })
  images: any[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  // ═══════════════════════════════════════════════════════════════
  // HELPER METHODS
  // ═══════════════════════════════════════════════════════════════

  /** Returns the materialized path string */
  getFullPath(): string {
    return this.path || this.slug;
  }

  /** Returns the depth level */
  getLevel(): number {
    return this.level || 1;
  }

  /**
   * Returns breadcrumb chain from path.
   * e.g., "fruits/fresh/seasonal" → ["fruits", "fresh", "seasonal"]
   */
  getBreadcrumbSlugs(): string[] {
    if (!this.path) return [this.slug];
    return this.path.split('/');
  }
}
