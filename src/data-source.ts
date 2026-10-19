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
const requiredEnvVars = ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE'];
for (const v of requiredEnvVars) {
  if (!process.env[v]) {
    throw new Error(`Missing required env var: ${v}. Ensure .env file exists or variable is set.`);
  }
}

export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432'),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  synchronize: false, // NEVER synchronize via CLI
  entities: [resolve('src/**/*.entity.{ts,js}')],
  migrations: [resolve('src/migrations/**/*.{ts,js}')],
  migrationsTableName: 'typeorm_migrations',
  logging: true,
});

