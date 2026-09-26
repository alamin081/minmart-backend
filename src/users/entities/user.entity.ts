import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  Index,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { Role } from '../../common/enums/role.enum';
import { AccountStatus } from '../../common/enums/account-status.enum';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  full_name: string;

  @Index()
  @Column({ type: 'varchar', length: 150, unique: true, nullable: true })
  email: string;

  @Index()
  @Column({ type: 'varchar', length: 20, unique: true })
  phone: string;

  @Column({ type: 'varchar', select: false })
  password: string;

  @Index()
  @Column({ type: 'enum', enum: Role, default: Role.USER })
  role: Role;

  @Index()
  @Column({ type: 'enum', enum: AccountStatus, default: AccountStatus.ACTIVE })
  status: AccountStatus;

  // Profile fields (merged from Customer_profile)
  @Column({ type: 'varchar', length: 500, nullable: true })
  address: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  avatar_url: string;

  // Auth tokens
  /** @deprecated Use user_sessions table instead. Kept for backward compatibility. */
  @Column({ type: 'varchar', nullable: true, select: false })
  refresh_token: string;

  @Column({ type: 'varchar', nullable: true, select: false })
  password_reset_token: string;

  @Column({ type: 'timestamp', nullable: true, select: false })
  password_reset_expires: Date;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deleted_at: Date;
}
