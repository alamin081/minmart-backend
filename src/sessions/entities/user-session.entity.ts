import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
  Check,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import {
  SessionRevocationReason,
  SessionDeviceType,
  TokenHashAlg,
} from '../session.constants';

/**
 * Tracks individual login sessions across devices.
 * Each row = one refresh token issued on a specific device.
 *
 * Schema owned by HardenUserSessions1725300000000; every index and the
 * CHECK below are declared here too, so entity and database agree.
 */
@Entity('user_sessions')
@Index('idx_user_sessions_family', ['token_family_id'])
@Index('idx_user_sessions_user_live', ['user_id'], { where: '"revoked_at" IS NULL' })
@Index('idx_user_sessions_cleanup', ['expires_at'], { where: '"revoked_at" IS NULL' })
@Check('CHK_user_sessions_token_hash_alg', `"token_hash_alg" IN ('bcrypt', 'sha256')`)
export class UserSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'int' })
  user_id: number;

  /**
   * Hash of the current refresh token. Its algorithm is token_hash_alg:
   * sha256 (64 hex chars) for every session written since B1, bcrypt
   * for older rows until their first refresh upgrades them.
   */
  @Column({ type: 'varchar' })
  refresh_token_hash: string;

  /** Parsed User-Agent string (e.g. "Chrome 120 on Windows 11") */
  @Column({ type: 'varchar', length: 255, nullable: true })
  device_info: string;

  /** Client IP at login time */
  @Column({ type: 'varchar', length: 45, nullable: true })
  ip_address: string;

  /**
   * Idle expiry. Slides forward on each rotation, clamped to
   * absolute_expires_at.
   */
  @Index()
  @Column({ type: 'timestamp' })
  expires_at: Date;

  /** Updated on every token refresh — tracks real activity */
  @Column({ type: 'timestamp', nullable: true })
  last_active_at: Date;

  /**
   * false = session has been revoked (logout, admin action, password reset).
   *
   * Kept in step with revoked_at by every revoke path, so an image that
   * predates B1 still sees correct state on rollback. Superseded by
   * revoked_at; dropped by a later migration.
   */
  @Index()
  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  /**
   * Groups every token descended from one login. Reuse revokes the family.
   * The default only serves inserts from the pre-B1 image; new code sets it.
   */
  @Column({ type: 'uuid', default: () => 'uuid_generate_v4()' })
  token_family_id: string;

  /** SHA-256 of the token this one replaced — read by the grace window and reuse detection. */
  @Column({ type: 'char', length: 64, nullable: true })
  previous_token_hash: string | null;

  /** Start of the grace window. Distinct from last_active_at. */
  @Column({ type: 'timestamptz', nullable: true })
  last_rotated_at: Date | null;

  /**
   * Hard ceiling, written once at login and never moved.
   * The default (the web ceiling) only serves the pre-B1 image.
   */
  @Column({ type: 'timestamptz', default: () => "now() + interval '30 days'" })
  absolute_expires_at: Date;

  /** When the session was revoked. NULL = live. */
  @Column({ type: 'timestamptz', nullable: true })
  revoked_at: Date | null;

  @Column({
    type: 'enum',
    enum: SessionRevocationReason,
    enumName: 'session_revocation_reason',
    nullable: true,
  })
  revocation_reason: SessionRevocationReason | null;

  /** Server-derived; drives the lifetime table. Never read from a request body. */
  @Column({
    type: 'enum',
    enum: SessionDeviceType,
    enumName: 'session_device_type',
    default: SessionDeviceType.WEB,
  })
  device_type: SessionDeviceType;

  @Column({ type: 'varchar', length: 32, nullable: true })
  app_version: string | null;

  @Column({ type: 'varchar', length: 10, default: TokenHashAlg.BCRYPT })
  token_hash_alg: TokenHashAlg;
}
