import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Stores every search query for analytics:
 * - Popular searches
 * - Zero-result queries
 * - Click-through tracking
 */
// Maintained by SearchService.ensureSearchInfrastructure(); declared
// here so the schema diff stops proposing to drop it.
//
// Deliberately NOT declared: idx_search_logs_normalized. It is an exact
// duplicate of the index the @Index() on normalized_query already
// creates (IDX_38e082e19524deb0e40b37d018), so declaring it would
// legitimise a redundant index rather than remove it.
@Index('idx_search_logs_created', ['created_at'])
@Entity('search_logs')
export class SearchLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 500 })
  query: string;

  /** Normalized query (lowercase, trimmed) */
  @Index()
  @Column({ type: 'varchar', length: 500 })
  normalized_query: string;

  @Column({ type: 'int', default: 0 })
  result_count: number;

  @Column({ type: 'int', nullable: true })
  user_id?: number;

  /** Filters applied (JSONB) */
  @Column({ type: 'jsonb', nullable: true })
  filters?: Record<string, any>;

  /** Search execution time in ms */
  @Column({ type: 'int', default: 0 })
  execution_time_ms: number;

  /** Product ID clicked from results (populated via click tracking) */
  @Column({ type: 'int', nullable: true })
  clicked_product_id?: number;

  @CreateDateColumn()
  created_at: Date;
}
