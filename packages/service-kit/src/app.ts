import cors from 'cors';
import helmet from 'helmet';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router
} from 'express';
import { requestLogger } from './logger';
import { HttpError, sendErrorResponse } from './response';

export type RouteInfo = {
  path: string;
  router: Router;
};

type CreateAppOptions = {
  /** Public prefix the gateway routes to this service, e.g. "/api/event". */
  basePath: string;
  routes: RouteInfo[];
  corsOrigin: string;
  /** Adds `${basePath}/ready`: 200 when it resolves true, else 503 so the gateway stops routing here. */
  readinessCheck?: () => Promise<boolean>;
};

/** Express app with the middleware, health route, 404 and error handler every service shares. */
export function createApp({
  basePath,
  routes,
  corsOrigin,
  readinessCheck
}: CreateAppOptions): Express {
  const app = express();

  /* Behind Traefik: trust one proxy hop so req.ip / req.protocol reflect the client. */
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(express.json());
  app.use(cors({ origin: corsOrigin }));
  app.use(requestLogger);

  /* Liveness: is the process alive? Must not check the DB, or a DB outage restarts every instance. */
  app.get(`${basePath}/health`, (_, res) => {
    res.status(200).json({ message: 'Api is up & running!!!' });
  });

  if (readinessCheck) {
    app.get(`${basePath}/ready`, async (_, res) => {
      const ready = await readinessCheck();
      res.status(ready ? 200 : 503).json({ ready });
    });
  }

  routes.forEach(route => app.use(route.path, route.router));

  app.use((req, res) => sendErrorResponse(res, {
    statusCode: 404,
    message: '404 - Not Found',
    error: `No route exists for this endpoint: "${req.originalUrl}"`
  }));

  /**
   * Must keep all 4 params so Express treats it as the error handler. Catches
   * next(err) and, in Express 5, rejected promises from async handlers.
   */
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    /* Response already streaming: let Express's default handler close the connection. */
    if (res.headersSent) {
      return next(err);
    }
    if (err instanceof HttpError) {
      return sendErrorResponse(res, {
        statusCode: err.statusCode,
        message: err.message,
        error: err.message,
        validationErrors: err.validationErrors
      });
    }
    /* body-parser errors (malformed JSON 400, payload too large 413) carry a 4xx status. */
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return sendErrorResponse(res, { statusCode: status, message: (err as Error).message, error: err });
    }
    return sendErrorResponse(res, { error: err });
  });

  return app;
}
