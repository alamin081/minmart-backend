import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { SoftDeletableEntity } from '../../common/entities/soft-deletable.entity';

// Partial index over soft-deleted rows, created by migration
// 1725100000000-AddDeletedByAndPartialIndexes. Declared here so the
// schema diff matches the migration instead of proposing to drop it
// once that migration has run. TypeORM's IndexOptions.where reproduces
// the migration's WHERE clause exactly.
@Index('idx_coupons_deleted_at', ['deleted_at'], { where: '"deleted_at" IS NOT NULL' })
@Entity('coupons')
export class Coupon extends SoftDeletableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 50, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string;

  @Column({ type: 'varchar', length: 20 })
  discount_type: string; // PERCENTAGE | FIXED

  @Column('decimal', { precision: 10, scale: 2 })
  discount_value: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0 })
  min_order_amount: number;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  max_discount_amount: number;

  @Column({ type: 'varchar', length: 50, nullable: true })
  target_segment: string;

  @Column({ type: 'int', nullable: true })
  usage_limit: number;

  @Column({ type: 'int', default: 0 })
  used_count: number;

  @Column({ type: 'int', default: 1 })
  per_user_limit: number;

  @Column({ type: 'timestamp' })
  valid_from: Date;

  @Column({ type: 'timestamp' })
  valid_until: Date;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
