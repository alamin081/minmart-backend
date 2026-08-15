import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

/**
 * Stores S3-compatible storage configurations.
 * access_key and secret_key are AES-256-GCM encrypted at rest.
 */
@Entity('storage_configs')
export class StorageConfig {
  @PrimaryGeneratedColumn()
  id: number;

  /** Provider type: 'S3' | 'MINIO' | 'R2' | 'SPACES' | 'DATABASE' */
  @Column({ type: 'varchar', length: 50 })
  provider: string;

  /** S3-compatible endpoint URL (e.g. https://s3.amazonaws.com) */
  @Column({ type: 'varchar', length: 500, nullable: true })
  endpoint: string | null;

  /** AWS region or equivalent (e.g. 'us-east-1', 'auto' for R2) */
  @Column({ type: 'varchar', length: 50, nullable: true })
  region: string | null;

  /** Bucket name */
  @Column({ type: 'varchar', length: 255, nullable: true })
  bucket: string | null;

  /** Encrypted access key (AES-256-GCM) */
  @Column({ type: 'text', nullable: true })
  access_key: string | null;

  /** Encrypted secret key (AES-256-GCM) */
  @Column({ type: 'text', nullable: true })
  secret_key: string | null;

  /** Whether to use path-style addressing (required for MinIO) */
  @Column({ type: 'boolean', default: false })
  force_path_style: boolean;

  /** Only one config can be active at a time */
  @Column({ type: 'boolean', default: false })
  is_active: boolean;

  /** Whether connectivity to this config has been verified */
  @Column({ type: 'boolean', default: false })
  is_verified: boolean;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: User | null;

  @Column({ type: 'int', nullable: true })
  created_by: number | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
