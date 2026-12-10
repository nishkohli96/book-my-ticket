import { Router, type Response } from 'express';
import {
  loginRateLimiter,
  signupRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter
} from './middleware';
import authService from './service';
import type * as AuthTypes from './types';

const authRouter = Router();

/**
 * POST: /api/user/v1/auth/signup
 * Register a new user
 */
authRouter.post(
  '/signup',
  signupRateLimiter,
  function signupUser(
    req: AuthTypes.UserSignupRequest,
    res: Response
  ) {
    return authService.signupUser(res, req.body);
  }
);

/**
 * POST: /api/user/v1/auth/signup
 * Login existing user
 */
authRouter.post(
  '/login',
  loginRateLimiter,
  function loginUser(
    req: AuthTypes.UserLoginRequest,
    res: Response
  ) {
    return authService.loginUser(res, req.body);
  }
);

/**
 * POST: /api/user/v1/auth/oauth
 * Find-or-create a user for an OAuth sign-in (Google).
 */
authRouter.post(
  '/oauth',
  function oauthSignIn(
    req: AuthTypes.OAuthSignInRequest,
    res: Response
  ) {
    return authService.findOrCreateOAuthUser(res, req.body);
  }
);

/**
 * POST: /api/user/v1/auth/forgot-password
 * Email a single-use reset link (always 200, to avoid revealing registered emails).
 */
authRouter.post(
  '/forgot-password',
  forgotPasswordRateLimiter,
  function forgotPassword(
    req: AuthTypes.ForgotPasswordRequest,
    res: Response
  ) {
    return authService.forgotPassword(res, req.body);
  }
);

/**
 * POST: /api/user/v1/auth/reset-password
 * Redeem a reset token, set the new password and revoke all sessions.
 */
authRouter.post(
  '/reset-password',
  resetPasswordRateLimiter,
  function resetPassword(
    req: AuthTypes.ResetPasswordRequest,
    res: Response
  ) {
    return authService.resetPassword(res, req.body);
  }
);

export { authRouter };
