import type { Response } from 'express';
import { and, eq, isNull, ne } from 'drizzle-orm';
import {
  editProfileSchema,
  type EditProfileFormData,
  type UserProfileDetails
} from '@book-my-ticket/common';
import { postgresDatabase } from '@/db';
import { usersSchema, userSessionsSchema } from '@/db/schema';
import { sendSuccessResponse, sendErrorResponse } from '@/utils';

class ProfileService {
  async getProfile(res: Response, userId: string) {
    try {
      const [user] = await postgresDatabase.db
        .select({
          id: usersSchema.id,
          firstName: usersSchema.firstName,
          lastName: usersSchema.lastName,
          email: usersSchema.email,
          phoneNumber: {
            phone: usersSchema.phone,
            country: usersSchema.phoneCountry,
            dialCode: usersSchema.phoneDialCode,
            phoneNo: usersSchema.phoneNo,
          }
        })
        .from(usersSchema)
        .where(eq(usersSchema.id, userId))
        .limit(1);

      if (!user) {
        return sendErrorResponse(res, {
          statusCode: 404,
          message: 'User not found',
          error: 'No user with this id',
        });
      }

      const profileDetails: UserProfileDetails = {
        ...user,
        phoneNumber: {
          phone: user.phoneNumber.phone ?? '',
          country: user.phoneNumber.country ?? '',
          dialCode: user.phoneNumber.dialCode ?? '',
          phoneNo: user.phoneNumber.phoneNo ?? '',
        },
      };
      return sendSuccessResponse(res, { data: profileDetails });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  async updateProfile(
    res: Response,
    userId: string,
    body: EditProfileFormData
  ) {
    const parsedBody = editProfileSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid profile details',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const {
      firstName,
      lastName,
      email,
      phoneNumber
    } = parsedBody.data;

    try {
      const [emailOwner] = await postgresDatabase.db
        .select({ id: usersSchema.id })
        .from(usersSchema)
        .where(and(eq(usersSchema.email, email), ne(usersSchema.id, userId)))
        .limit(1);

      if (emailOwner) {
        return sendErrorResponse(res, {
          statusCode: 409,
          message: 'An account with this email already exists',
          error: 'Email already registered',
        });
      }

      const [updatedUser] = await postgresDatabase.db
        .update(usersSchema)
        .set({
          firstName,
          lastName,
          email,
          phone: phoneNumber.phone,
          phoneCountry: phoneNumber.country,
          phoneDialCode: phoneNumber.dialCode,
          phoneNo: phoneNumber.phoneNo,
        })
        .where(eq(usersSchema.id, userId))
        .returning({
          id: usersSchema.id,
          firstName: usersSchema.firstName,
          lastName: usersSchema.lastName,
          email: usersSchema.email,
          phoneNumber: {
            phone: usersSchema.phone,
            country: usersSchema.phoneCountry,
            dialCode: usersSchema.phoneDialCode,
            phoneNo: usersSchema.phoneNo,
          }
        });

      if (!updatedUser) {
        return sendErrorResponse(res, {
          statusCode: 404,
          message: 'User not found',
          error: 'No user with this id',
        });
      }

      const profileDetails: UserProfileDetails = {
        ...updatedUser,
        phoneNumber: {
          phone: updatedUser.phoneNumber.phone ?? '',
          country: updatedUser.phoneNumber.country ?? '',
          dialCode: updatedUser.phoneNumber.dialCode ?? '',
          phoneNo: updatedUser.phoneNumber.phoneNo ?? '',
        },
      };

      return sendSuccessResponse(res, {
        message: 'Profile updated successfully.',
        data: profileDetails,
      });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  /**
   * Soft-deactivates the account (`isActive = false`, row and bookings kept)
   * and revokes every session, so refresh fails at once. An access token
   * already issued stays valid until it expires, since `authenticate` does
   * no DB lookup.
   */
  async deactivateAccount(res: Response, userId: string) {
    try {
      const deactivated = await postgresDatabase.db.transaction(async tx => {
        const [user] = await tx
          .update(usersSchema)
          .set({ isActive: false })
          .where(and(eq(usersSchema.id, userId), eq(usersSchema.isActive, true)))
          .returning({ id: usersSchema.id });

        if (!user) {
          return false;
        }

        await tx
          .update(userSessionsSchema)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(userSessionsSchema.userId, userId),
              isNull(userSessionsSchema.revokedAt)
            )
          );

        return true;
      });

      if (!deactivated) {
        return sendErrorResponse(res, {
          statusCode: 404,
          message: 'Account not found or already deactivated',
          error: 'Account not found',
        });
      }

      return sendSuccessResponse(res, { message: 'Account deactivated.' });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }
}

const profileService = new ProfileService();
export default profileService;
