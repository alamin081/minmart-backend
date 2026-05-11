import {
  Entity, PrimaryGeneratedColumn, Column, UpdateDateColumn, Index,
} from 'typeorm';

@Entity('settings')
export class Setting {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 100, unique: true })
  key: string;

  @Column({ type: 'text' })
  value: string;

  @Column({ type: 'varchar', length: 20, default: 'string' })
  type: string; // string, number, boolean, json

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string;

  @UpdateDateColumn()
  updated_at: Date;
}
