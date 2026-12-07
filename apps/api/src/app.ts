import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { API_BASE_PATH, type HealthResponse } from '@pms/shared';
import type { Logger } from 'pino';
import type { Queryable } from './db/tx.js';
import { silentLogger } from './lib/log.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { requestLog } from './middleware/requestLog.js';
import { organizationRoutes } from './modules/organization/organization.routes.js';
import { systemRoutes } from './modules/system/system.routes.js';
import { buildOpenApiDocument } from './openapi/document.js';

export interface AppDependencies {
  db: Queryable;
  log?: Logger;
}

/** Builds the Express application. Kept apart from `server.ts` so tests use it without opening a port. */
export function createApp({ db, log = silentLogger }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestId);
  app.use(requestLog(log));
  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));

  const openApiDocument = buildOpenApiDocument();
  const api = Router();
  api.get('/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });
  api.get('/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  api.use(systemRoutes(db));
  api.use(organizationRoutes(db));
  app.use(API_BASE_PATH, api);

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
