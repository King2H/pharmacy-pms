import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { Guard } from '../../middleware/guard.js';
import { dashboardController } from './dashboard.controller.js';

/**
 * The dashboard (#139): any signed-in user, who gets only the tiles whose page they may open (DASHBOARD_TILE_PAGES).
 */
export function dashboardRoutes(db: Queryable, guard: Guard): Router {
  const controller = dashboardController(db);
  return Router().get('/dashboard', guard(), controller.dashboard);
}
