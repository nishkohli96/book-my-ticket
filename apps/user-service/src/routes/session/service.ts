import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { Response } from 'express';
import { eq } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import type { UserSession } from '@book-my-ticket/common';
import { postgresDatabase } from '@/db';
import { usersSchema } from '@/db/schema';
import {
  signAccessToken,
  generateRefreshToken,
  nextRefreshToken,
  hashToken,
  sessionStore
} from '@/lib';
import type { SessionDeviceInfo } from '@/types';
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

/* Bodies are untyped JSON; an `undefined` here would otherwise reach Redis as a key part. */
function isNonEmptyString(value: unknown, maxLength = 256): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

/* Optional metadata: a bad value is dropped, never a reason to refuse the sign-in. */
function optionalString(value: unknown, maxLength: number) {
  return isNonEmptyString(value, maxLength) ? value : null;
}

function toDeviceInfo(body: Record<string, unknown>, requestId: unknown): SessionDeviceInfo {
  const ip = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
  return {
    deviceId: optionalString(body.deviceId, 128),
    deviceName: optionalString(body.deviceName, 150),
    deviceType: optionalString(body.deviceType, 30),
    ipAddress: isIP(ip) ? ip : null,
    userAgent: optionalString(body.userAgent, 1024),
    requestId: optionalString(requestId, 64),
  };
}

function badRequest(res: Response, message: string) {
  return sendErrorResponse(res, { statusCode: 400, message, error: 'Validation failed' });
}

class SessionService {
  /**
   * One session per signed-in device, up to `MAX_SESSIONS_PER_USER` (3). A
   * fourth sign-in drops the user's oldest session, whose next refresh fails.
   * Sessions live in Redis (see session-store). Only the web server calls
   * this (see `requireInternalSecret`), after it has verified the sign-in.
   */
  async createSession(res: Response, userId: unknown, device: Record<string, unknown> = {}) {
    if (!isNonEmptyString(userId)) {
      return badRequest(res, 'userId is required');
    }

    try {
      const [user] = await postgresDatabase.db
        .select({ isActive: usersSchema.isActive })
        .from(usersSchema)
        .where(eq(usersSchema.id, userId))
        .limit(1);

      if (!user) {
        return sendErrorResponse(res, { statusCode: 404, message: 'User not found', error: 'Not found' });
      }
      if (!user.isActive) {
        return sendErrorResponse(res, {
          statusCode: 403,
          message: 'This account has been deactivated.',
          error: 'Account deactivated',
        });
      }

      const tokens = buildTokenPair(userId, randomUUID());
      await sessionStore.create(
        userId,
        tokens.sessionId,
        tokens.refreshTokenHash,
        toDeviceInfo(device, res.locals.requestId)
      );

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
   * Rotation: a used refresh token is replaced by a new one on every refresh,
   * alongside a fresh access token. Limits how long a leaked refresh token
   * stays useful. The new token is derived from the old one (`nextRefreshToken`),
   * so a retried or parallel refresh within the grace period gets the same
   * pair instead of failing and signing the user out; after the grace period
   * the old token matches nothing. The session keeps its id (and its slot),
   * and dies at its maximum age however often it is refreshed.
   */
  async refreshSession(res: Response, refreshToken: unknown) {
    if (!isNonEmptyString(refreshToken)) {
      return badRequest(res, 'refreshToken is required');
    }

    try {
      const newRefreshToken = nextRefreshToken(refreshToken);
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

  async revokeSession(res: Response, sessionId: unknown) {
    if (!isNonEmptyString(sessionId)) {
      return badRequest(res, 'Session id is required');
    }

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
