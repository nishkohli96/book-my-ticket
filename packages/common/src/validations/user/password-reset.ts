import { z } from 'zod';
import { signUpSchema } from './signup';

export const forgotPasswordSchema = signUpSchema.pick({ email: true });

export type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = signUpSchema.pick({ password: true }).extend({
  /** Opaque token from the reset link. */
  token: z.string('Reset token is required').min(1, { message: 'Reset token is required' }),
});

export type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;
