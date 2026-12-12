import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken, sessionStore } from '@/lib';
import { sendErrorResponse } from '@/utils';

/**
 * Verifies the `Authorization: Bearer <accessToken>` header against the
 * signed JWT, then checks its session is still live in Redis (one cheap
 * EXISTS), so logout, eviction by a newer device, password reset and account
 * deactivation take effect at once instead of when the access token expires.
 * Redis down means 503: the session can't be confirmed.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.header('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;

  const payload = token ? verifyAccessToken(token) : null;
  if (!payload) {
    return sendErrorResponse(res, {
      statusCode: 401,
      message: 'Invalid or expired access token',
      error: 'Authentication failed',
    });
  }

  let sessionActive: boolean;
  try {
    sessionActive = await sessionStore.isActive(payload.sessionId);
  } catch {
    return sendErrorResponse(res, {
      statusCode: 503,
      message: 'Service temporarily unavailable',
      error: 'Session check failed',
    });
  }
  if (!sessionActive) {
    return sendErrorResponse(res, {
      statusCode: 401,
      message: 'Session has ended',
      error: 'Authentication failed',
    });
  }

  req.userId = payload.userId;
  next();
}
