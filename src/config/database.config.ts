import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { parseDbPort } from './env.validation';

/**
 * Environment-aware TypeORM database configuration.
 *
 * CRITICAL SAFETY RULES:
 * - synchronize=true ONLY in development
 * - every environment uses migrations, run EXPLICITLY
 * - the application never migrates its own schema at startup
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
    host: configService.get<string>('DB_HOST'),
    port: parseDbPort(configService.get<string>('DB_PORT')),
    username: configService.get<string>('DB_USERNAME'),
    password: configService.get<string>('DB_PASSWORD'),
    database: configService.get<string>('DB_DATABASE'),

    // CRITICAL: Never synchronize in production/staging
    synchronize,

    // Never migrate on boot, in any environment.
    //
    // This used to be `isProduction || isStaging`, which meant a
    // staging or production deploy silently applied whatever was
    // pending — with no backup taken, no orphan-count re-check before
    // a destructive DELETE, and no human looking at the result. With
    // migrationsTransactionMode left at its default of 'all', one
    // failure in that batch also rolls back the others, so a boot-time
    // run could leave the schema behind the code and the app crash-
    // looping against columns that were never added.
    //
    // Migrations are now a deliberate step in the deploy pipeline:
    //   npm run migration:run     (before the new image starts)
    // See docs/ for the full MIG runbook.
    migrationsRun: false,

    // Migration settings.
    //
    // The glob is anchored to the timestamp prefix every migration
    // filename carries. A plain `**/*.{ts,js}` also matched the
    // co-located `*.spec.ts`, and TypeORM then evaluated a Jest file
    // as a migration module — which fails with `describe is not
    // defined` and takes the whole CLI down with it.
    migrations: [__dirname + '/../migrations/[0-9]*-*.{ts,js}'],
    migrationsTableName: 'typeorm_migrations',

    // Auto-load entities from all modules
    autoLoadEntities: true,

    // Logging
    logging: nodeEnv === 'development' ? ['error', 'warn'] : ['error'],
  };
};
