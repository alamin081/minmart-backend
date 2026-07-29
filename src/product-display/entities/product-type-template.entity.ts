import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/**
 * ProductTypeTemplate — Default display configuration per product_type.
 *
 * When resolving a product's display, the system looks up the template
 * matching the product's normalized product_type. If none matches,
 * the 'default' template is used as GLOBAL_DEFAULT_TEMPLATE.
 */
@Entity('product_type_templates')
export class ProductTypeTemplate {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100 })
  product_type: string;

  /**
   * @deprecated Derive visibility from layout_config.sections instead.
   * Deprecated: derive visibility from layout_config.sections instead.
   * Retained for backward compatibility — will be dropped in a future migration.
   *
   * Map of field_key → boolean. true = visible on storefront.
   * e.g. { "brand": true, "ingredients": true, "fragrance": false }
   */
  @Column({ type: 'jsonb', default: {} })
  visible_fields: Record<string, boolean>;

  /**
   * Layout configuration with ordered sections.
   * e.g. { sections: [{ key: "highlights", type: "FIELD_LIST", title: "...", order: 0, fields: [...] }] }
   */
  @Column({ type: 'jsonb', default: {} })
  layout_config: Record<string, any>;

  /**
   * Card display configuration.
   * e.g. { show: ["image","name","price","rating","discount_badge","stock_status"] }
   */
  @Column({ type: 'jsonb', default: {} })
  card_config: Record<string, any>;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
