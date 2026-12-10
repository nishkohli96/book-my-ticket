import rateLimit, { type Options } from 'express-rate-limit';
import { sendErrorResponse } from '@/utils';

type RateLimiterOptions = Partial<
  Pick<Options, 'keyGenerator' | 'skipSuccessfulRequests'>
>
& Pick<Options, 'windowMs' | 'limit'> & {
  /* Unique per limiter: becomes the Redis key prefix (`rl:<name>:`) once a shared store is added. */
  name: string;
  message: string;
};

/**
 * Every limiter goes through here, so moving to Redis is a one-line change:
 *   store: new RedisStore({ sendCommand: (...args) => redis.sendCommand(args), prefix: `rl:${name}:` })
 * (rate-limit-redis). Each limiter needs its own store instance, hence the per-limiter prefix.
 * shortcut: in-memory store is per instance; add the Redis store once user-service runs >1 replica.
 */
export function createRateLimiter({ name, message, ...options }: RateLimiterOptions) {
  return rateLimit({
    ...options,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => sendErrorResponse(res, {
      statusCode: 429,
      message,
      error: `${name} rate limit exceeded`,
    }),
  });
}
