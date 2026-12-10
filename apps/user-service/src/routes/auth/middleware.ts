import type { Request } from 'express';
import { createRateLimiter } from '@/lib';

const ONE_MINUTE = 60 * 1000;

const emailKey = (req: Request) => {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' && email.trim()
    ? `email:${email.trim().toLowerCase()}`
    : 'email:none';
};

/**
 * Keyed by email, not IP: the web BFF calls this service from its server,
 * so every browser user shares the BFF's IP.
 * Only failed attempts count, so a user who logs in fine is never blocked.
 */
export const loginRateLimiter = createRateLimiter({
  name: 'login',
  windowMs: ONE_MINUTE,
  limit: 5,
  skipSuccessfulRequests: true,
  keyGenerator: emailKey,
  message: 'Too many login attempts. Try again in a minute.',
});

/**
 * One shared bucket per instance: a ceiling that keeps bcrypt hashing and Neon
 * inserts from being flooded. It is not per client: until the BFF forwards the
 * client IP, every signup arrives from the same address.
 */
export const signupRateLimiter = createRateLimiter({
  name: 'signup',
  windowMs: ONE_MINUTE,
  limit: 60,
  keyGenerator: () => 'all',
  message: 'Too many signups right now. Try again in a minute.',
});
