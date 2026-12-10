# @book-my-ticket/service-kit

Shared plumbing for the backend services (user, event, booking). It holds the
code every Express service needs but that has nothing to do with any one
service's business logic, so each service only writes its own routes.

**Node only.** Never import this from `apps/web`. Use `@book-my-ticket/common`
for anything the browser also needs (validation schemas, shared types).

## What's inside

| Export | Purpose |
|---|---|
| `createApp` | Express app with the shared middleware: trust proxy, helmet, JSON body, CORS, request logging, `<basePath>/health` (liveness), optional `<basePath>/ready` (readiness), 404 and the global error handler. |
| `startServer` | Runs `onStart` (e.g. DB connect), listens on the port, and runs `onStop` on `SIGTERM`/`SIGINT`. |
| `authenticate`, `verifyAccessToken` | Verifies the `Authorization: Bearer` access token that user-service signs (shared `JWT_SECRET`) and sets `req.userId`. |
| `sendSuccessResponse`, `sendErrorResponse`, `HttpError` | The standard `{ success, status, message, data }` response shape. Throw `HttpError` from a handler to answer with a specific status. |
| `logger`, `requestLogger`, `levelForStatus` | Winston logger. One log line per request with an `x-request-id` and duration; 4xx logged as `warn`, 5xx as `error`. |

## Usage

```ts
import { createApp, startServer } from '@book-my-ticket/service-kit';

const app = createApp({
  basePath: '/api/event',
  routes: [{ path: '/api/event/events', router: eventsRouter }],
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  readinessCheck: () => db.ping(),
});

await startServer({ app, port: 8002, onStart: db.connect, onStop: db.disconnect });
```

## What belongs here

- **Yes:** plumbing that is identical across services: app shell, logging,
  response format, token verification.
- **No:** business logic, DB schemas or anything one service owns. Sharing
  those couples services together, so they could no longer deploy on their own.

## Build

Services import the built output (`dist`), so rebuild after changing `src`:

```bash
pnpm --filter @book-my-ticket/service-kit lib:build
```
