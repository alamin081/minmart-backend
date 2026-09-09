import { DeleteDateColumn, Column } from 'typeorm';

/**
 * Shared base class for entities that support soft-delete.
 * Provides deleted_at (TypeORM soft-delete) and deleted_by (audit trail).
 * Extend this instead of manually adding @DeleteDateColumn to each entity.
 */
export abstract class SoftDeletableEntity {
  @DeleteDateColumn({ nullable: true, type: 'timestamp' })
  deleted_at: Date | null;

  @Column({ type: 'int', nullable: true })
  deleted_by: number | null;
}
