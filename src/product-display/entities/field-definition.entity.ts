import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * FieldDefinition — Registry of all toggle-able fields.
 *
 * System fields map 1:1 to real product/variant columns.
 * Custom starter fields (is_system=false) are suggestions for the "Add Custom Field" picker.
 * Admins can also create ad-hoc custom fields not in this registry.
 */
@Entity('field_definitions')
export class FieldDefinition {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100 })
  field_key: string;

  @Column({ type: 'varchar', length: 150 })
  label: string;

  @Column({ type: 'varchar', length: 30 })
  data_type: string; // FieldDataType enum value

  @Column({ type: 'varchar', length: 30 })
  source: string; // FieldSource enum value

  /**
   * Optional: which product_type values this field is relevant for.
   * null = applicable to all types. e.g. ["food","beverage"] = only food/beverage templates.
   */
  @Column({ type: 'jsonb', nullable: true })
  applicable_product_types: string[] | null;

  /**
   * System fields (true) are auto-seeded from real schema columns.
   * Non-system fields (false) are custom attribute starters or admin-added.
   */
  @Column({ type: 'boolean', default: true })
  is_system: boolean;

  @CreateDateColumn()
  created_at: Date;
}
