import { defEnvVariable } from '@book-my-ticket/common';

export const ENV_CONFIG = Object.freeze({
  env: defEnvVariable('NODE_ENV', 'development'),
  port: defEnvVariable('PORT', '8001'),
  corsOrigin: defEnvVariable('CORS_ORIGIN', 'http://localhost:3000'),
  ticketMasterApiKey: defEnvVariable('TICKETMASTER_API_KEY'),
  jwt: {
    secret: defEnvVariable('JWT_SECRET'),
    /** Short-lived - a stolen access token is only useful for this long. */
    accessTokenExpiry: defEnvVariable('JWT_ACCESS_TOKEN_EXPIRY', '15m'),
    /** How long an unused refresh token stays valid. */
    refreshTokenExpiryDays: Number(defEnvVariable('JWT_REFRESH_TOKEN_EXPIRY_DAYS', '30')),
  },
  /** Max signed-in devices per user; the oldest session is dropped when a new one exceeds it. */
  maxSessionsPerUser: Number(defEnvVariable('MAX_SESSIONS_PER_USER', '3')) || 3,
  /** Use `rediss://` (TLS) for a hosted Redis. */
  redis: {
    url: defEnvVariable('REDIS_URL', 'redis://localhost:6379'),
  },
  postgres: {
    user: defEnvVariable('POSTGRES_USERNAME', 'postgres'),
    password: defEnvVariable('POSTGRES_PASSWORD', 'postgres'),
    host: defEnvVariable('POSTGRES_HOSTNAME', 'localhost'),
    port: defEnvVariable('POSTGRES_PORT', '5432'),
    db: defEnvVariable('POSTGRES_DB', 'postgres'),
    /**
     * Optional, comma-separated (e.g. "1.1.1.1,8.8.8.8")
     * Resolve the host with these DNS servers instead of the OS.
     */
    dnsServers: process.env.POSTGRES_DNS_SERVERS?.trim() ?? '',
    /** Max connections per instance. Total across instances = replicas x poolSize; keep it under the Neon pooler limit. */
    poolSize: Number(defEnvVariable('POSTGRES_POOL_SIZE', '10')) || 10,
  }
});

export const isProductionEnv = ENV_CONFIG.env === 'production';
