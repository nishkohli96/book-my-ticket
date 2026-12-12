import { Router, type Response } from 'express';
import sessionService from './service';
import {
  requireInternalSecret,
  createSessionRateLimiter,
  refreshSessionRateLimiter
} from './middleware';
import type * as SessionTypes from './types';

const sessionRouter = Router();

/* Every session route is server-to-server: only the Next.js BFF may call them. */
sessionRouter.use(requireInternalSecret);

/**
 * POST: /api/user/sessions
 * Create a session for a user: one per signed-in device, and a sign-in over
 * the device limit drops the user's oldest session (see service for detail).
 *
 * Called only by the Next.js BFF right after it has verified a sign-in
 * (Credentials or OAuth).
 */
sessionRouter.post(
  '/',
  createSessionRateLimiter,
  function createSession(
    req: SessionTypes.CreateSessionRequest,
    res: Response
  ) {
    const { userId, ...device } = req.body;
    return sessionService.createSession(res, userId, device);
  }
);

/**
 * POST: /api/user/sessions/refresh
 * Trade a valid refresh token for a new access + refresh token pair.
 * Rotates the refresh token - the one just used stops working after a short
 * grace period (a retried refresh gets the same pair back).
 */
sessionRouter.post(
  '/refresh',
  refreshSessionRateLimiter,
  function refreshSession(
    req: SessionTypes.RefreshSessionRequest,
    res: Response
  ) {
    return sessionService.refreshSession(res, req.body.refreshToken);
  }
);

/**
 * DELETE: /api/user/sessions/:id
 * Explicit logout - revoke a session immediately.
 */
sessionRouter.delete(
  '/:id',
  function deleteSession(req, res: Response) {
    return sessionService.revokeSession(res, req.params.id);
  }
);

export { sessionRouter };
