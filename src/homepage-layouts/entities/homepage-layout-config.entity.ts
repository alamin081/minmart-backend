import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { PlacementZone } from '../../promo-banners/entities/promo-banner.entity';
import { User } from '../../users/entities/user.entity';

/**
 * Supported layout styles for storefront promo banner zones.
 */
export enum LayoutType {
  CAROUSEL = 'carousel',
  SINGLE = 'single',
  GRID = 'grid',
  HERO_SIDE = 'hero_side',
  TWO_COLUMN = 'two_column',
  HERO_CARDS = 'hero_cards',
  SPLIT = 'split',
  STRIP = 'strip',
}

/**
 * Interface representing the JSONB settings schema for a zone layout.
 */
export interface LayoutSettings {
  animation_type?: 'slide' | 'fade' | 'zoom' | 'none';
  auto_play?: boolean;
  transition_speed?: number; // millisecond transition speed (e.g. 5000 = 5s)
  gap?: 'none' | 'small' | 'medium' | 'large';
  border_radius?: 'none' | 'rounded' | 'rounded-lg' | 'rounded-2xl' | 'rounded-full';
  padding_y?: 'none' | 'py-2' | 'py-4' | 'py-6';
  mobile_behavior?: 'stack' | 'scroll' | 'hide_secondary';
}

@Entity('homepage_layout_configs')
export class HomepageLayoutConfig {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({
    type: 'varchar',
    length: 30,
    unique: true,
    nullable: false,
  })
  placement_zone: PlacementZone;

  @Column({
    type: 'varchar',
    length: 30,
    nullable: false,
    default: LayoutType.CAROUSEL,
  })
  layout_type: LayoutType;

  @Column({
    type: 'jsonb',
    nullable: true,
  })
  settings: LayoutSettings | null;

  @Index()
  @Column({
    type: 'boolean',
    default: true,
    nullable: false,
  })
  is_active: boolean;

  // ─── Audit ───

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater: User | null;

  @Column({ type: 'int', nullable: true })
  updated_by: number | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
