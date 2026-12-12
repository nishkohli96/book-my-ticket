import { type Request } from 'express';

/* Fields are `unknown`: bodies are untrusted JSON, and the service validates them. */
export type CreateSessionRequest = Request<object, object, { userId?: unknown }>;

export type RefreshSessionRequest = Request<object, object, { refreshToken?: unknown }>;
