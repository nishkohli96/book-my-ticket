import { defEnvVariable } from '@book-my-ticket/common';

export const ENV_CONFIG = Object.freeze({
  apiUrl: defEnvVariable('GATEWAY_URL', 'http://localhost:8000'),
  nextAuthSecret: defEnvVariable('AUTH_SECRET'),
  /** Same value as user-service's INTERNAL_API_SECRET; server-side only, never sent to the browser. */
  internalApiSecret: defEnvVariable('INTERNAL_API_SECRET'),
  google: {
    clientId: defEnvVariable('AUTH_GOOGLE_ID'),
    secret: defEnvVariable('AUTH_GOOGLE_SECRET')
  }
});

export const USER_API_VERSION = 'v1';

export const apiServicesUrl = Object.freeze({
  user: `${ENV_CONFIG.apiUrl}/api/user/${USER_API_VERSION}`,
  event: `${ENV_CONFIG.apiUrl}/api/event`,
  booking: `${ENV_CONFIG.apiUrl}/api/booking`
});
