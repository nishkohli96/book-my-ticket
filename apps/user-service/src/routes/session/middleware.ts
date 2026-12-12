import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ENV_CONFIG } from '@/constants';
import { createRateLimiter, hashToken } from '@/lib';
import { sendErrorResponse } from '@/utils';

/**
 * The session routes mint and revoke tokens for any userId they are given, so
 * only the web server (BFF) may call them. It sends the shared secret in
 * `x-internal-secret`; browsers never see it.
 */
export function requireInternalSecret(req: Request, res: Response, next: NextFunction) {
  const given = Buffer.from(req.header('x-internal-secret') ?? '');
  const expected = Buffer.from(ENV_CONFIG.internalApiSecret);

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return sendErrorResponse(res, {
      statusCode: 401,
      message: 'Unauthorized',
      error: 'Authentication failed',
    });
  }
  next();
}

/*
 * Every call comes from the web server's IP, so these are keyed by what the
 * call is about, not by IP. Defense in depth: the secret is the real gate.
 */

/** Caps sign-ins per user, so a flood of creates can't churn through the device limit. */
export const createSessionRateLimiter = createRateLimiter({
  name: 'create-session',
  windowMs: 60 * 1000,
  limit: 10,
  keyGenerator: req => String(req.body?.userId),
  message: 'Too many sign-ins. Try again shortly.',
});

/** A device refreshes about once per access-token lifetime; retries and tabs fit well under this. */
export const refreshSessionRateLimiter = createRateLimiter({
  name: 'refresh-session',
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: req => hashToken(String(req.body?.refreshToken)),
  message: 'Too many refresh attempts. Try again shortly.',
});
