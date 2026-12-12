import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserSession } from '@book-my-ticket/common';
import {
  signAccessToken,
  generateRefreshToken,
  hashToken,
  sessionStore
} from '@/lib';
import {
  sendSuccessResponse,
  sendErrorResponse,
} from '@/utils';

type BuildTokenDetails = Omit<UserSession, 'refreshToken'> & {
  refreshToken: string;
  refreshTokenHash: string;
};

function buildTokenPair(
  userId: string,
  sessionId: string,
  refreshToken = generateRefreshToken()
): BuildTokenDetails {
  const accessToken = signAccessToken({ userId, sessionId });
  const { exp } = jwt.decode(accessToken) as { exp: number };

  return {
    sessionId,
    accessToken,
    accessTokenExpiresAt: exp * 1000,
    refreshToken,
    refreshTokenHash: hashToken(refreshToken),
  };
}

class SessionService {
  /**
   * One session per signed-in device, up to `MAX_SESSIONS_PER_USER` (3). A
   * fourth sign-in drops the user's oldest session, whose next refresh fails.
   * Sessions live in Redis (see session-store).
   */
  async createSession(res: Response, userId: string) {
    try {
      const tokens = buildTokenPair(userId, randomUUID());
      await sessionStore.create(userId, tokens.sessionId, tokens.refreshTokenHash);

      const userSession: UserSession = {
        sessionId: tokens.sessionId,
        accessToken: tokens.accessToken,
        accessTokenExpiresAt: tokens.accessTokenExpiresAt,
        refreshToken: tokens.refreshToken,
      };

      return sendSuccessResponse(res, { statusCode: 201, data: userSession });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  /**
   * Rotation: a used refresh token is immediately replaced by a new one on
   * every refresh, alongside a fresh access token. Limits how long a leaked
   * refresh token stays useful, and a reused (already-rotated) token matches
   * nothing. The session keeps its id, so the device keeps its slot.
   */
  async refreshSession(res: Response, refreshToken: string) {
    try {
      const newRefreshToken = generateRefreshToken();
      const session = await sessionStore.rotate(hashToken(refreshToken), hashToken(newRefreshToken));

      if (!session) {
        return sendErrorResponse(res, {
          statusCode: 401,
          message: 'Invalid or expired refresh token',
          error: 'Refresh failed',
        });
      }

      const tokens = buildTokenPair(session.userId, session.sessionId, newRefreshToken);

      const userSession: UserSession = {
        sessionId: tokens.sessionId,
        accessToken: tokens.accessToken,
        accessTokenExpiresAt: tokens.accessTokenExpiresAt,
        refreshToken: tokens.refreshToken,
      };

      return sendSuccessResponse(res, { data: userSession });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  async revokeSession(res: Response, sessionId: string) {
    try {
      await sessionStore.revoke(sessionId);

      return sendSuccessResponse(res, { message: 'Session revoked.' });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }
}

const sessionService = new SessionService();
export default sessionService;
