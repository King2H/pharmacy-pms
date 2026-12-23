import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { systemController } from './system.controller.js';

/** Addresses, middleware and controller only. The status (#155) is for those who look after backups. */
export function systemRoutes(db: Queryable, guard: Guard): Router {
  const controller = systemController(db);
  return Router()
    .get('/system/clock', controller.clock)
    .get('/system/status', guard(), authorize('backups.manage'), controller.status);
}
