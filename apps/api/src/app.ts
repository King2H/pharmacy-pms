import express, { type Express } from 'express';
import { API_BASE_PATH, type HealthResponse } from '@pms/shared';

/** Builds the Express application. Kept apart from `server.ts` so tests use it without opening a port. */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });
  app.use(API_BASE_PATH, api);

  // Placeholder until the error contract (#16): unknown addresses answer JSON, not Express's HTML page.
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such address' } });
  });

  return app;
}
