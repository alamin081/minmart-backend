import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { CollectionProduct } from './collection-product.entity';
import { CollectionRules, CollectionType } from '../interfaces/collection-rules.interface';

@Entity('collections')
export class Collection {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Index()
  @Column({ type: 'varchar', length: 255, unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Index()
  @Column({ type: 'varchar', length: 20 })
  type: CollectionType;

  /** Rules for auto collections (JSONB) */
  @Column({ type: 'jsonb', nullable: true })
  rules: CollectionRules;

  @Column({ type: 'varchar', length: 500, nullable: true })
  image_url: string;

  @Column({ type: 'bytea', nullable: true })
  image_data: Buffer;

  @Column({ type: 'varchar', length: 100, nullable: true })
  mime_type: string;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Index()
  @Column({ type: 'boolean', default: false })
  is_featured: boolean;

  @Column({ type: 'int', default: 0 })
  display_order: number;

  /** Timestamp of last auto-refresh */
  @Column({ type: 'timestamp', nullable: true })
  last_refreshed_at: Date;

  @OneToMany(() => CollectionProduct, (cp) => cp.collection, { cascade: true })
  collection_products: CollectionProduct[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
