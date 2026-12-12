import Redis from 'ioredis';
import { ENV_CONFIG } from '@/constants';
/* Not the '@/middleware' barrel: it pulls in '@/lib', which imports this file (a cycle). */
import { winstonLogger } from '@/middleware/winston-logger';

/**
 * Created at import (not in bootstrap) so modules that need it at load time,
 * like the rate-limit stores, can queue commands until it connects.
 * `maxRetriesPerRequest` makes a command fail after 2 retries instead of
 * hanging while Redis is down.
 */
export const redis = new Redis(ENV_CONFIG.redis.url, { maxRetriesPerRequest: 2 });

/* Without a listener, a connection error would crash the process as an unhandled 'error' event. */
redis.on('error', error => winstonLogger.error('Redis error:', error));

/** Fails startup fast if Redis is unreachable. */
export async function connectRedis() {
  await redis.ping();
  winstonLogger.info('Connected to Redis');
}

export async function disconnectRedis() {
  await redis.quit();
}
