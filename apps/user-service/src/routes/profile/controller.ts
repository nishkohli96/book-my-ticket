import { Router, type Response } from 'express';
import { authenticate } from '@/middleware';
import profileService from './service';
import type * as ProfileTypes from './types';

const profileRouter = Router();

profileRouter.use(authenticate);

/**
 * GET: /api/user/profile
 * Fetch the authenticated user's profile.
 */
profileRouter.get(
  '/',
  function getProfile(req: ProfileTypes.GetProfileRequest, res: Response) {
    return profileService.getProfile(res, req.userId as string);
  }
);

/**
 * PATCH: /api/user/profile
 * Update the authenticated user's profile.
 */
profileRouter.patch(
  '/',
  function updateProfile(
    req: ProfileTypes.UpdateProfileRequest,
    res: Response
  ) {
    return profileService.updateProfile(res, req.userId as string, req.body);
  }
);

/**
 * POST: /api/user/v1/profile/deactivate
 * Deactivate the authenticated user's account and sign them out everywhere.
 */
profileRouter.post(
  '/deactivate',
  function deactivateAccount(req: ProfileTypes.GetProfileRequest, res: Response) {
    return profileService.deactivateAccount(res, req.userId as string);
  }
);

export { profileRouter };
