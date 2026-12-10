import { loginSchema, type LoginFormData } from './login';
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordFormData,
  type ResetPasswordFormData
} from './password-reset';
import {
  userValidation,
  signUpSchema,
  editProfileSchema,
  oauthSignInSchema,
  oauthProviders,
  type SignUpFormData,
  type EditProfileFormData,
  type OAuthSignInData
} from './signup';

export {
  userValidation,
  signUpSchema,
  editProfileSchema,
  oauthSignInSchema,
  oauthProviders,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema
};

export type {
  SignUpFormData,
  EditProfileFormData,
  OAuthSignInData,
  LoginFormData,
  ForgotPasswordFormData,
  ResetPasswordFormData
};
