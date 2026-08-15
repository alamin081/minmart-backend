import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Dedicated blob storage table for the DatabaseStorageProvider.
 * Isolated from business tables — stores raw binary data keyed by unique object key.
 */
@Entity('storage_blobs')
export class StorageBlob {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 500 })
  key: string;

  @Column({ type: 'bytea' })
  data: Buffer;

  @Column({ type: 'varchar', length: 100 })
  mime_type: string;

  @Column({ type: 'int' })
  size: number;

  @CreateDateColumn()
  created_at: Date;
}
