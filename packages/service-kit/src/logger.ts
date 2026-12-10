/* eslint-disable @typescript-eslint/restrict-template-expressions */
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { addColors, createLogger, format, transports } from 'winston';

const { combine, timestamp, printf } = format;

const customLevels = {
  levels: { error: 0, warn: 1, info: 2, http: 3, success: 4 },
  colors: {
    error: 'bold red blackBG',
    warn: 'italic yellow',
    info: 'blue',
    http: 'magenta',
    success: 'green'
  }
};

export const logger = createLogger({
  levels: customLevels.levels,
  format: combine(
    timestamp({ format: 'DD-MM-YYYY HH:mm:ss' }),
    format.splat(),
    printf(({ level, message, timestamp }) => `[ ${level} ]:: ${timestamp} - ${message}`)
  ),
  transports: [
    new transports.File({ filename: 'logs/error.log', level: 'error' }),
    new transports.File({ filename: 'logs/info-warning.log' })
  ]
});

addColors(customLevels.colors);

if (process.env.NODE_ENV !== 'production') {
  logger.add(new transports.Console({ format: format.colorize({ all: true }) }));
}

/* Accept an upstream id (Traefik, the BFF) only if it is short and log-safe. */
const SAFE_REQUEST_ID = /^[\w-]{1,64}$/;

/** Log level for a finished response: 5xx is an error, 4xx is the client's fault so only a warning. */
export function levelForStatus(statusCode: number) {
  if (statusCode >= 500) {
    return 'error';
  }
  return statusCode >= 400 ? 'warn' : 'info';
}

/**
 * One line per request with a request id and duration. The id is echoed in
 * the `x-request-id` header and kept in `res.locals.requestId`, so error
 * logs and client reports can be matched to this line.
 */
export function requestLogger(request: Request, response: Response, next: NextFunction) {
  const incomingId = request.get('x-request-id');
  const requestId = incomingId && SAFE_REQUEST_ID.test(incomingId) ? incomingId : randomUUID();
  response.locals.requestId = requestId;
  response.setHeader('x-request-id', requestId);

  const start = process.hrtime.bigint();
  response.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    logger.log(
      levelForStatus(response.statusCode),
      `[${requestId}] ${request.method} ${request.originalUrl} ${response.statusCode} ${durationMs.toFixed(1)}ms`
    );
  });
  next();
}
