import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

/**
 * Tracks individual login sessions across devices.
 * Each row = one refresh token issued on a specific device.
 */
@Entity('user_sessions')
export class UserSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'int' })
  user_id: number;

  /** bcrypt hash of the refresh token — validated on refresh/revoke */
  @Column({ type: 'varchar' })
  refresh_token_hash: string;

  /** Parsed User-Agent string (e.g. "Chrome 120 on Windows 11") */
  @Column({ type: 'varchar', length: 255, nullable: true })
  device_info: string;

  /** Client IP at login time */
  @Column({ type: 'varchar', length: 45, nullable: true })
  ip_address: string;

  /** When the refresh token expires (matches JWT_REFRESH_EXPIRY) */
  @Index()
  @Column({ type: 'timestamp' })
  expires_at: Date;

  /** Updated on every token refresh — tracks real activity */
  @Column({ type: 'timestamp', nullable: true })
  last_active_at: Date;

  /** false = session has been revoked (logout, admin action, password reset) */
  @Index()
  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;
}
