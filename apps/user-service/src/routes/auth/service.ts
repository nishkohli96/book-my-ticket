import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import {
  signUpSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  oauthSignInSchema,
  UserIdentityProvider,
  type SignUpFormData,
  type UserLoginDetails,
  type OAuthSignInData,
  type OAuthUserDetails
} from '@book-my-ticket/common';
import { postgresDatabase } from '@/db';
import {
  usersSchema,
  userIdentitiesSchema,
  passwordResetTokensSchema
} from '@/db/schema';
import { isProductionEnv } from '@/constants';
import {
  hashPassword,
  comparePassword,
  generateRefreshToken,
  hashToken,
  sessionStore
} from '@/lib';
import { winstonLogger } from '@/middleware';
import { SessionRevocationReason } from '@/types';
import {
  sendSuccessResponse,
  sendErrorResponse
} from '@/utils';

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

class AuthService {
  async signupUser(res: Response, body: SignUpFormData) {
    const parsedBody = signUpSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid signup details',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const {
      firstName,
      lastName,
      phoneNumber,
      email,
      password
    } = parsedBody.data;

    try {
      /* Check if user already exists */
      const [existingUser] = await postgresDatabase.db
        .select({ id: usersSchema.id })
        .from(usersSchema)
        .where(eq(usersSchema.email, email))
        .limit(1);

      if (existingUser) {
        return sendErrorResponse(res, {
          statusCode: 409,
          message: 'An account with this email already exists',
          error: 'Email already registered',
        });
      }

      const passwordHash = await hashPassword(password);

      const newUser = await postgresDatabase.db.transaction(async tx => {
        const [user] = await tx
          .insert(usersSchema)
          .values({
            id: randomUUID(),
            firstName,
            lastName,
            email,
            phone: phoneNumber.phone,
            phoneCountry: phoneNumber.country,
            phoneDialCode: phoneNumber.dialCode,
            phoneNo: phoneNumber.phoneNo,
            passwordHash,
          })
          .returning({
            id: usersSchema.id,
            firstName: usersSchema.firstName,
            lastName: usersSchema.lastName,
            email: usersSchema.email,
            phone: usersSchema.phone,
            phoneCountry: usersSchema.phoneCountry,
            phoneDialCode: usersSchema.phoneDialCode,
            phoneNo: usersSchema.phoneNo,
          });

        await tx.insert(userIdentitiesSchema).values({
          id: randomUUID(),
          userId: user.id,
          provider: UserIdentityProvider.CREDENTIALS,
        });

        return user;
      });

      /**
       * 201 Created is the correct convention for an endpoint that
       * creates a new resource.
       */
      return sendSuccessResponse(res, {
        statusCode: 201,
        message: 'User successfully registered.',
        data: newUser
      });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  async loginUser(res: Response, body: unknown) {
    const parsedBody = loginSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid login details',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const { email, password } = parsedBody.data;

    try {
      /**
       * db.select().limit(1) returns an array — [user] destructures the first row;
       * if no match, array is empty.
       */
      const [user] = await postgresDatabase.db
        .select({
          id: usersSchema.id,
          firstName: usersSchema.firstName,
          lastName: usersSchema.lastName,
          email: usersSchema.email,
          passwordHash: usersSchema.passwordHash,
          isActive: usersSchema.isActive,
        })
        .from(usersSchema)
        .where(eq(usersSchema.email, email))
        .limit(1);

      /**
       * Distinguishing "user doesn't exist" vs "wrong password" is a classic
       * user-enumeration vulnerability. It lets attackers brute-force which
       * emails are registered.
       */
      if (!user?.passwordHash || !(await comparePassword(password, user.passwordHash))) {
        return sendErrorResponse(res, {
          statusCode: 401,
          message: 'Invalid email or password',
          error: 'Authentication failed',
        });
      }

      /* Checked only after the password matches, so this can't reveal which emails exist. */
      if (!user.isActive) {
        return sendErrorResponse(res, {
          statusCode: 403,
          message: 'This account has been deactivated.',
          error: 'Account deactivated',
        });
      }

      const loginDetails: UserLoginDetails = {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email
      };

      return sendSuccessResponse(res, {
        message: 'Login successful.',
        data: loginDetails,
      });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  /**
   * Find-or-create for OAuth providers (Google, and Apple later). Checks
   * three cases in order:
   *  1. A user already signed in with this exact provider account before
   *     - matched via the (provider, providerAccountId) identity row.
   *  2. A user with this email already exists via a different provider or
   *     a password - link this new identity to that same user.
   *  3. Neither exists - create both the user and its identity row.
   *
   * There is no password or phone number at this point for a brand new
   * user - those columns stay null until collected via the edit-profile flow.
   */
  async findOrCreateOAuthUser(res: Response, body: OAuthSignInData) {
    const parsedBody = oauthSignInSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid sign-in details',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const {
      firstName,
      lastName,
      email,
      provider,
      providerAccountId,
      avatar
    } = parsedBody.data;

    try {
      const [identity] = await postgresDatabase.db
        .select({ userId: userIdentitiesSchema.userId })
        .from(userIdentitiesSchema)
        .where(
          and(
            eq(userIdentitiesSchema.provider, provider),
            eq(userIdentitiesSchema.providerAccountId, providerAccountId)
          )
        )
        .limit(1);

      const existingUserId = identity?.userId;

      const [existingUser] = existingUserId
        ? await postgresDatabase.db
          .select({
            id: usersSchema.id,
            firstName: usersSchema.firstName,
            lastName: usersSchema.lastName,
            email: usersSchema.email,
            phone: usersSchema.phone,
            avatar: usersSchema.avatar,
            isActive: usersSchema.isActive,
          })
          .from(usersSchema)
          .where(eq(usersSchema.id, existingUserId))
          .limit(1)
        : await postgresDatabase.db
          .select({
            id: usersSchema.id,
            firstName: usersSchema.firstName,
            lastName: usersSchema.lastName,
            email: usersSchema.email,
            phone: usersSchema.phone,
            avatar: usersSchema.avatar,
            isActive: usersSchema.isActive,
          })
          .from(usersSchema)
          .where(eq(usersSchema.email, email))
          .limit(1);

      if (existingUser) {
        if (!existingUser.isActive) {
          return sendErrorResponse(res, {
            statusCode: 403,
            message: 'This account has been deactivated.',
            error: 'Account deactivated',
          });
        }

        if (!identity) {
          await postgresDatabase.db.insert(userIdentitiesSchema).values({
            id: randomUUID(),
            userId: existingUser.id,
            provider,
            providerAccountId,
          });
        }

        /* Keep the stored avatar synced with the provider's latest one. */
        const currentAvatar = avatar && avatar !== existingUser.avatar
          ? (
            await postgresDatabase.db
              .update(usersSchema)
              .set({ avatar })
              .where(eq(usersSchema.id, existingUser.id))
              .returning({ avatar: usersSchema.avatar })
          )[0].avatar
          : existingUser.avatar;

        const userDetails: OAuthUserDetails = {
          id: existingUser.id,
          firstName: existingUser.firstName,
          lastName: existingUser.lastName,
          email: existingUser.email,
          hasPhoneNumber: Boolean(existingUser.phone),
          avatar: currentAvatar,
        };
        return sendSuccessResponse(res, { data: userDetails });
      }

      const newUser = await postgresDatabase.db.transaction(async tx => {
        const [user] = await tx
          .insert(usersSchema)
          .values({
            id: randomUUID(),
            firstName,
            lastName,
            email,
            avatar,
          })
          .returning({
            id: usersSchema.id,
            firstName: usersSchema.firstName,
            lastName: usersSchema.lastName,
            email: usersSchema.email,
            avatar: usersSchema.avatar,
          });

        await tx.insert(userIdentitiesSchema).values({
          id: randomUUID(),
          userId: user.id,
          provider,
          providerAccountId,
        });
        return user;
      });

      const userDetails: OAuthUserDetails = {
        ...newUser,
        hasPhoneNumber: false
      };

      return sendSuccessResponse(res, {
        statusCode: 201,
        data: userDetails,
      });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }
  /**
   * Always answers 200 with the same message, whether or not the email is
   * registered, so this endpoint can't be used to find out which emails exist.
   */
  async forgotPassword(res: Response, body: unknown) {
    const parsedBody = forgotPasswordSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid email',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const genericResponse = () => sendSuccessResponse(res, {
      message: 'If an account exists for this email, a password reset link has been sent.',
    });

    try {
      const [user] = await postgresDatabase.db
        .select({ id: usersSchema.id })
        .from(usersSchema)
        .where(
          and(
            eq(usersSchema.email, parsedBody.data.email),
            eq(usersSchema.isActive, true)
          )
        )
        .limit(1);

      if (!user) {
        return genericResponse();
      }

      const token = generateRefreshToken();
      await postgresDatabase.db.transaction(async tx => {
        /* Only the newest link works: retire any earlier unused ones. */
        await tx
          .update(passwordResetTokensSchema)
          .set({ usedAt: new Date() })
          .where(
            and(
              eq(passwordResetTokensSchema.userId, user.id),
              isNull(passwordResetTokensSchema.usedAt)
            )
          );

        await tx.insert(passwordResetTokensSchema).values({
          id: randomUUID(),
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
        });
      });

      /* shortcut: no mailer yet, so the token is only logged outside production; send it by email before launch. */
      if (!isProductionEnv) {
        winstonLogger.info(`Password reset token for user ${user.id}: ${token}`);
      }

      return genericResponse();
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }

  /**
   * Redeems a reset token: sets the new password and signs the user out of
   * every session, so anyone holding an old refresh token is locked out.
   */
  async resetPassword(res: Response, body: unknown) {
    const parsedBody = resetPasswordSchema.safeParse(body);
    if (!parsedBody.success) {
      return sendErrorResponse(res, {
        statusCode: 400,
        message: 'Invalid reset details',
        error: 'Validation failed',
        validationErrors: parsedBody.error.issues.map(issue => issue.message),
      });
    }

    const { token, password } = parsedBody.data;
    const tokenHash = hashToken(token);
    const invalidTokenResponse = () => sendErrorResponse(res, {
      statusCode: 400,
      message: 'This reset link is invalid or has expired.',
      error: 'Invalid reset token',
    });
    const isRedeemable = and(
      eq(passwordResetTokensSchema.tokenHash, tokenHash),
      isNull(passwordResetTokensSchema.usedAt),
      gt(passwordResetTokensSchema.expiresAt, new Date())
    );

    try {
      /* Cheap lookup first, so bogus tokens never cost a bcrypt hash. */
      const [resetToken] = await postgresDatabase.db
        .select({ id: passwordResetTokensSchema.id })
        .from(passwordResetTokensSchema)
        .where(isRedeemable)
        .limit(1);

      if (!resetToken) {
        return invalidTokenResponse();
      }

      const passwordHash = await hashPassword(password);

      const redeemed = await postgresDatabase.db.transaction(async tx => {
        /* Conditional update claims the token atomically: two concurrent resets can't both win. */
        const [claimed] = await tx
          .update(passwordResetTokensSchema)
          .set({ usedAt: new Date() })
          .where(isRedeemable)
          .returning({ userId: passwordResetTokensSchema.userId });

        if (!claimed) {
          return null;
        }

        await tx
          .update(usersSchema)
          .set({ passwordHash })
          .where(eq(usersSchema.id, claimed.userId));

        return claimed.userId;
      });

      if (!redeemed) {
        return invalidTokenResponse();
      }

      /* shortcut: runs after the DB commit, so a Redis outage here leaves old sessions alive until they expire; add an outbox/retry if that matters. */
      await sessionStore.revokeAllForUser(redeemed, SessionRevocationReason.PASSWORD_RESET);

      return sendSuccessResponse(res, {
        message: 'Password has been reset. Please log in with your new password.',
      });
    } catch(error) {
      return sendErrorResponse(res, { error });
    }
  }
}

const authService = new AuthService();
export default authService;
