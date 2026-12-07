import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { systemController } from './system.controller.js';

/** Addresses, middleware and controller only. */
export function systemRoutes(db: Queryable): Router {
  const controller = systemController(db);
  return Router().get('/system/clock', controller.clock);
}
