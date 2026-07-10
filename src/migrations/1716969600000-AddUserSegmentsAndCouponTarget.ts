import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Create user_segments table and add target_segment column to coupons
 */
export class AddUserSegmentsAndCouponTarget1716969600000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Starting migration: Add user segments and coupon targeting...\n');

    // Create user_segments table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_segments (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        segment_type VARCHAR(50) NOT NULL,
        document_url VARCHAR(500),
        verified_at TIMESTAMP,
        verified_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        CONSTRAINT unique_user_segment UNIQUE(user_id, segment_type)
      )
    `);
    console.log('   ✅ user_segments table created');

    // Add target_segment to coupons
    await queryRunner.query(`
      ALTER TABLE coupons
      ADD COLUMN IF NOT EXISTS target_segment VARCHAR(50)
    `);
    console.log('   ✅ target_segment column added to coupons table');

    // Create indexes
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_user_segments_user ON user_segments(user_id)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_user_segments_type ON user_segments(segment_type)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_user_segments_verified ON user_segments(verified_at)`);
    console.log('   ✅ 3 indexes created');

    console.log('\n═══════════════════════════════════════════════════════');
    console.log('✅ Migration complete: Segment targeted discount system ready!');
    console.log('═══════════════════════════════════════════════════════\n');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    console.log('🔄 Rolling back: Dropping user_segments and target_segment from coupons...\n');
    await queryRunner.query(`DROP TABLE IF EXISTS user_segments`);
    await queryRunner.query(`ALTER TABLE coupons DROP COLUMN IF EXISTS target_segment`);
    console.log('✅ Rollback complete\n');
  }
}
