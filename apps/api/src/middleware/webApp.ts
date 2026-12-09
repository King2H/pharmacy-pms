import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import express, { Router } from 'express';

/**
 * Serves the built web app (`apps/web/dist`) from the API's own origin, as the production image does
 * (ADR-0005): hashed files under /assets are cached for a year; every other address without a file extension
 * answers index.html, so the app's own routes (/users, /audit) open directly. /api is never answered here.
 * The page is read once at start: a missing build stops the API instead of failing on the first visit.
 */
export function webApp(dir: string): Router {
  const page = readFileSync(join(dir, 'index.html'));
  const router = Router();
  router.use('/assets', express.static(join(dir, 'assets'), { index: false, immutable: true, maxAge: '1y' }));
  router.use(express.static(dir, { index: false, maxAge: 0 }));
  router.use((req, res, next) => {
    const isPage = (req.method === 'GET' || req.method === 'HEAD') && extname(req.path) === '';
    if (!isPage || req.path === '/api' || req.path.startsWith('/api/') || req.path.startsWith('/assets/')) {
      next();
      return;
    }
    res.set('Cache-Control', 'no-cache').type('html').send(page);
  });
  return router;
}
