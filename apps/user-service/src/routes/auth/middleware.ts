import type { Request } from 'express';
import { createRateLimiter, hashToken } from '@/lib';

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
 * One shared bucket across all instances: a ceiling that keeps bcrypt hashing and Neon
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

/**
 * Per email, over 15 minutes rather than one: each request sends an email,
 * and a per-minute window would let anyone bomb a victim's inbox with 180 mails an hour.
 */
export const forgotPasswordRateLimiter = createRateLimiter({
  name: 'forgot-password',
  windowMs: 15 * ONE_MINUTE,
  limit: 3,
  keyGenerator: emailKey,
  message: 'Too many reset requests. Try again in 15 minutes.',
});

/**
 * Keyed by the token's hash (never the raw token, which would end up in Redis).
 * Tokens are 384-bit random, so this is not brute-force protection - it stops a
 * single link being hammered. Bogus tokens fail on one indexed lookup before any bcrypt work.
 */
export const resetPasswordRateLimiter = createRateLimiter({
  name: 'reset-password',
  windowMs: ONE_MINUTE,
  limit: 5,
  keyGenerator: req => {
    const token: unknown = (req.body as { token?: unknown } | undefined)?.token;
    return typeof token === 'string' && token ? `token:${hashToken(token)}` : 'token:none';
  },
  message: 'Too many reset attempts. Try again in a minute.',
});
