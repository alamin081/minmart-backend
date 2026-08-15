import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Tracks individual row-level failures during legacy image migration.
 * Queryable via the GET /settings/storage/migration/status endpoint.
 */
@Entity('migration_failures')
export class MigrationFailure {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 50 })
  source_table: string;

  @Column({ type: 'int' })
  source_row_id: number;

  @Column({ type: 'text' })
  error_message: string;

  @CreateDateColumn()
  created_at: Date;
}
