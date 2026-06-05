import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';

/**
 * Environment-aware TypeORM database configuration.
 *
 * CRITICAL SAFETY RULES:
 * - synchronize=true ONLY in development
 * - production/staging MUST use migrations
 * - migrationsRun=true auto-runs pending migrations on startup
 */
export const getDatabaseConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => {
  const nodeEnv = configService.get<string>('NODE_ENV') || 'development';
  const isProduction = nodeEnv === 'production';
  const isStaging = nodeEnv === 'staging';

  // Explicit DB_SYNCHRONIZE takes precedence, but is overridden in prod/staging
  const explicitSync = configService.get('DB_SYNCHRONIZE') === 'true';
  const synchronize = isProduction || isStaging ? false : explicitSync;

  return {
    type: 'postgres',
    host: configService.get('DB_HOST') || 'localhost',
    port: configService.get<number>('DB_PORT') || 5432,
    username: configService.get('DB_USERNAME') || 'postgres',
    password: configService.get('DB_PASSWORD') || 'alamin',
    database: configService.get('DB_DATABASE') || 'MIN_MART',

    // CRITICAL: Never synchronize in production/staging
    synchronize,

    // Auto-run pending migrations in production/staging
    migrationsRun: isProduction || isStaging,

    // Migration settings
    migrations: [__dirname + '/../migrations/**/*.{ts,js}'],
    migrationsTableName: 'typeorm_migrations',

    // Auto-load entities from all modules
    autoLoadEntities: true,

    // Logging
    logging: nodeEnv === 'development' ? ['error', 'warn'] : ['error'],
  };
};
