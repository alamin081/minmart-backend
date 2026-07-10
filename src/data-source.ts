import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { resolve } from 'path';

// Load environment variables
dotenv.config();

/**
 * Standalone DataSource for TypeORM CLI migrations.
 *
 * Usage:
 *   npx typeorm migration:run -d src/data-source.ts
 *   npx typeorm migration:revert -d src/data-source.ts
 */
export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  username: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || 'alamin',
  database: process.env.DB_DATABASE || 'MIN_MART',
  synchronize: false, // NEVER synchronize via CLI
  entities: [resolve('src/**/*.entity.{ts,js}')],
  migrations: [resolve('src/migrations/**/*.{ts,js}')],
  migrationsTableName: 'typeorm_migrations',
  logging: true,
});

