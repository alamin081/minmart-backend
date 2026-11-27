import { MAX_CUTOVER_WINDOW_MS } from '../authentication/auth-cookies';
import { parseFrontendOrigin } from './cors.config';
import { parseClientIpSource, parseTrustedProxies } from '../common/http/client-ip';
import { RATE_LIMIT_ENV_KEYS } from './rate-limits';
import { parseSweepIntervalMs } from '../tracking/ws-sweep';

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

  // B2: an unparseable sunset date would silently decide whether legacy
  // tokens are accepted. Refuse to start instead. Unset is allowed and
  // means "legacy tokens still accepted".
  const sunset = config.LEGACY_TOKEN_SUNSET_AT;
  if (typeof sunset === 'string' && sunset.trim() !== '') {
    const iso = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
    if (!iso.test(sunset.trim()) || Number.isNaN(Date.parse(sunset))) {
      throw new Error(
        `Invalid LEGACY_TOKEN_SUNSET_AT: expected an ISO-8601 date or date-time ` +
          `(e.g. 2026-11-06T00:00:00+06:00).`,
      );
    }
  }

  // B3: cookie transport settings. A typo must not silently pick a mode.
  for (const key of ['AUTH_COOKIE_TRANSPORT', 'COOKIE_SECURE']) {
    const v = config[key];
    if (v !== undefined && v !== '' && v !== 'true' && v !== 'false') {
      throw new Error(`Invalid ${key}: expected "true" or "false".`);
    }
  }
  // Secure is forced on in production by the code; refuse a config that
  // asks otherwise rather than let it look as if it took effect.
  if (nodeEnv === 'production' && config.COOKIE_SECURE === 'false') {
    throw new Error('COOKIE_SECURE=false is not allowed in production: auth cookies are always Secure there.');
  }
  // The transitional window (body transport for web) may be at most 7 days.
  const cutover = config.LEGACY_COOKIE_CUTOVER_AT;
  if (typeof cutover === 'string' && cutover.trim() !== '') {
    const iso = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
    const at = Date.parse(cutover);
    if (!iso.test(cutover.trim()) || Number.isNaN(at)) {
      throw new Error('Invalid LEGACY_COOKIE_CUTOVER_AT: expected an ISO-8601 date-time (e.g. 2026-11-13T00:00:00+06:00).');
    }
    if (at - Date.now() > MAX_CUTOVER_WINDOW_MS) {
      throw new Error('LEGACY_COOKIE_CUTOVER_AT is more than 7 days away: the transitional window may not exceed 7 days.');
    }
  }
  // Exact-origin CORS needs a bare origin; `*` with credentials is never allowed.
  if (config.FRONTEND_URL !== undefined && config.FRONTEND_URL !== '') {
    parseFrontendOrigin(config.FRONTEND_URL);
  }

  // B6: which proxies may set the client IP. Never '*'.
  parseTrustedProxies(config.TRUSTED_PROXIES);
  // AUTH-2: which header a trusted proxy may name the client with.
  parseClientIpSource(config.CLIENT_IP_SOURCE);
  // AUTH-2: optional secret only Cloudflare adds (X-MM-Edge-Auth); long and random when set.
  if (config.EDGE_AUTH_SECRET !== undefined && config.EDGE_AUTH_SECRET !== '' && String(config.EDGE_AUTH_SECRET).trim().length < 32) {
    throw new Error('Invalid EDGE_AUTH_SECRET: expected at least 32 characters.');
  }
  // B6: per-session refresh throttle — positive integers when set.
  // AUTH-2: every rate-limit override is a positive integer too.
  for (const key of ['REFRESH_SESSION_LIMIT', 'REFRESH_SESSION_TTL_SECONDS', ...RATE_LIMIT_ENV_KEYS]) {
    const v = config[key];
    if (v !== undefined && v !== '' && !/^[1-9]\d*$/.test(String(v).trim())) {
      throw new Error(`Invalid ${key}: expected a positive integer.`);
    }
  }

  // B7: WebSocket session sweep interval, 5–50 s (default 30 s).
  parseSweepIntervalMs(config.WS_SWEEP_INTERVAL_MS);

  // Redis A & Redis B flags, ports, and DB indices.
  for (const key of ['REDIS_ENABLED', 'REDIS_CACHE_ENABLED']) {
    const v = config[key];
    if (v !== undefined && v !== '' && v !== true && v !== false && v !== 'true' && v !== 'false') {
      throw new Error(`Invalid ${key}: expected "true" or "false".`);
    }
  }
  for (const key of ['REDIS_PORT', 'REDIS_CACHE_PORT']) {
    const v = config[key];
    if (v !== undefined && v !== '') {
      const port = /^\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid ${key}: expected an integer between 1 and 65535.`);
      }
    }
  }
  for (const key of ['REDIS_DB', 'REDIS_CACHE_DB']) {
    const v = config[key];
    if (v !== undefined && v !== '') {
      const db = /^\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN;
      if (!Number.isInteger(db) || db < 0 || db > 15) {
        throw new Error(`Invalid ${key}: expected an integer between 0 and 15.`);
      }
    }
  }
  if (nodeEnv === 'production') {
    const redisOn = config.REDIS_ENABLED === true || config.REDIS_ENABLED === 'true';
    const cacheOn = config.REDIS_CACHE_ENABLED === true || config.REDIS_CACHE_ENABLED === 'true';
    if (redisOn && !String(config.REDIS_PASSWORD ?? '').trim()) {
      throw new Error('REDIS_PASSWORD is required in production when REDIS_ENABLED=true.');
    }
    if (cacheOn && !String(config.REDIS_CACHE_PASSWORD || config.REDIS_PASSWORD || '').trim()) {
      throw new Error('REDIS_CACHE_PASSWORD (or REDIS_PASSWORD) is required in production when REDIS_CACHE_ENABLED=true.');
    }
  }

  // Validate required database config
  const requiredVars = ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE'];
  for (const varName of requiredVars) {
    if (!config[varName]) {
      throw new Error(`Missing required environment variable: ${varName}`);
    }
  }

  // DB_PORT has no fallback: a silent 5432 would point at whatever
  // Postgres happens to listen there (locally, an unrelated instance).
  parseDbPort(config.DB_PORT);

  return config;
}

/**
 * DB_PORT as a TCP port number. Throws when it is missing or not an
 * integer in 1–65535. Shared by the app (database.config.ts) and the
 * migration CLI (data-source.ts) so both refuse the same values.
 */
export function parseDbPort(raw: unknown): number {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (text === '') {
    throw new Error('Missing required environment variable: DB_PORT');
  }
  const port = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid DB_PORT: expected an integer between 1 and 65535.');
  }
  return port;
}
