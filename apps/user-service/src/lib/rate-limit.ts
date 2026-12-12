import rateLimit, { type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { redis } from '@/db/redis';
import { sendErrorResponse } from '@/utils';

type RateLimiterOptions = Partial<
  Pick<Options, 'keyGenerator' | 'skipSuccessfulRequests'>
>
& Pick<Options, 'windowMs' | 'limit'> & {
  /* Unique per limiter: it is the Redis key prefix (`rl:<name>:`). */
  name: string;
  message: string;
};

/**
 * Counts live in Redis, so limits hold across replicas and restarts. Each
 * limiter needs its own store instance, hence the per-limiter prefix.
 * If Redis is down, requests are let through (`passOnStoreError`) rather than
 * blocking every login; the limits are off until it is back.
 */
export function createRateLimiter({ name, message, ...options }: RateLimiterOptions) {
  return rateLimit({
    ...options,
    store: new RedisStore({
      sendCommand: (command, ...args) => redis.call(command, ...args) as Promise<RedisReply>,
      prefix: `rl:${name}:`,
    }),
    passOnStoreError: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => sendErrorResponse(res, {
      statusCode: 429,
      message,
      error: `${name} rate limit exceeded`,
    }),
  });
}
