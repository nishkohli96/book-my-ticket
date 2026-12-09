import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { ENV_CONFIG } from '@/constants';
import { requestLogger } from '@/middleware';
import { postgresDatabase } from '@/db';
import { routesList } from '@/routes';
import { sendErrorResponse } from '@/utils';

type HealthResponse = {
  env: string;
  message: string;
};

const app = express();

/**
 * Behind Traefik: trust one proxy hop so req.ip / req.protocol
 * reflect the client.
 */
app.set('trust proxy', 1);

app.use(helmet());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  cors({
    origin: ENV_CONFIG.corsOrigin,
  })
);
app.use(requestLogger);

/**
 * Liveness: is the process alive?
 * If it fails, the orchestrator restarts the container. It must not check the DB.
 */
app.get('/api/user/health', (_, response: Response<HealthResponse>) => {
  response.status(200).json({
    env: ENV_CONFIG.env,
    message: 'Heartbeart OK!',
  });
});

/* Readiness: 503 when Postgres is unreachable, so the gateway stops routing here. */
app.get('/api/user/ready', async (_, response) => {
  const dbUp = await postgresDatabase.ping();
  response.status(dbUp ? 200 : 503).json({ db: dbUp ? 'up' : 'down' });
});

routesList.forEach(route => app.use(route.path, route.router));

/* 404 Handler - To be written at last */
app.use((req, res) => {
  const notFoundError = `No route exists for this endpoint: "${req.originalUrl}"`;
  return sendErrorResponse(res, {
    statusCode: 404,
    message: '404 - Not Found',
    error: notFoundError,
  });
});

/**
 * Global error handler - must be registered last, and must keep all 4
 * params (even if unused) so Express recognizes it as an error
 * handler. Catches anything passed to next(err), including rejected
 * promises returned from async route handlers in Express 5.
 */
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  /* Response already streaming: let Express's default handler close the connection. */
  if (res.headersSent) {
    return next(err);
  }
  /* body-parser errors (malformed JSON, payload too large) carry a 4xx status. */
  const status = (err as { status?: unknown })?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return sendErrorResponse(res, {
      statusCode: status,
      message: (err as Error).message,
      error: err,
    });
  }
  return sendErrorResponse(res, { error: err });
});

export default app;
