/**
 * Environment validation — runs on application startup.
 * Prevents dangerous misconfigurations (e.g., DB_SYNCHRONIZE=true in production).
 */
export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = (config.NODE_ENV as string) || 'development';
  const dbSync = config.DB_SYNCHRONIZE === 'true' || config.DB_SYNCHRONIZE === true;

  // CRITICAL: Prevent synchronize in production
  if (nodeEnv === 'production' && dbSync) {
    throw new Error(
      '🚨 CRITICAL: DB_SYNCHRONIZE cannot be true in production! ' +
      'Use migrations instead. Set DB_SYNCHRONIZE=false in your .env file.',
    );
  }

  // Warning for staging
  if (nodeEnv === 'staging' && dbSync) {
    throw new Error(
      '⚠️ WARNING: DB_SYNCHRONIZE should be false in staging! ' +
      'Staging should mirror production configuration.',
    );
  }

  // Validate required database config
  const requiredVars = ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE'];
  for (const varName of requiredVars) {
    if (!config[varName]) {
      throw new Error(`Missing required environment variable: ${varName}`);
    }
  }

  return config;
}
