import { createApp } from '@book-my-ticket/service-kit';
import { ENV_CONFIG } from '@/constants';
import { postgresDatabase } from '@/db';
import { routesList } from '@/routes';

/**
 * Shared service shell: trust proxy, helmet, JSON body, CORS, request logging,
 * /api/user/health (liveness), /api/user/ready (readiness), 404 and error handler.
 */
const app = createApp({
  basePath: '/api/user',
  routes: routesList,
  corsOrigin: ENV_CONFIG.corsOrigin,
  readinessCheck: () => postgresDatabase.ping(),
});

export default app;
