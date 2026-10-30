import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { resolve } from 'path';
import { parseDbPort } from './config/env.validation';

// Load environment variables
dotenv.config();

/**
 * Standalone DataSource for TypeORM CLI migrations.
 *
 * Usage:
 *   npx typeorm migration:run -d src/data-source.ts
 *   npx typeorm migration:revert -d src/data-source.ts
 */
const requiredEnvVars = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE'];
for (const v of requiredEnvVars) {
  if (!process.env[v]) {
    throw new Error(`Missing required env var: ${v}. Ensure .env file exists or variable is set.`);
  }
}

// No default port: the CLI must never silently reach a different
// Postgres (locally, 5432 is an unrelated instance; Docker is 5433).
const port = parseDbPort(process.env.DB_PORT);

export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port,
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  synchronize: false, // NEVER synchronize via CLI
  entities: [resolve('src/**/*.entity.{ts,js}')],
  // Anchored to the timestamp prefix so a co-located *.spec.ts is not
  // loaded as a migration — see database.config.ts for the full note.
  migrations: [resolve('src/migrations/[0-9]*-*.{ts,js}')],
  migrationsTableName: 'typeorm_migrations',
  logging: true,
});

