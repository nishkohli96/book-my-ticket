import type {
  SignUpFormData,
  LoginFormData,
  OAuthSignInData,
  ForgotPasswordFormData,
  ResetPasswordFormData
} from '@book-my-ticket/common';
import { type Request } from 'express';

export type UserSignupRequest = Request<object, object, SignUpFormData>;

export type UserLoginRequest = Request<object, object, LoginFormData>;

export type OAuthSignInRequest = Request<object, object, OAuthSignInData>;

export type ForgotPasswordRequest = Request<object, object, ForgotPasswordFormData>;

export type ResetPasswordRequest = Request<object, object, ResetPasswordFormData>;
