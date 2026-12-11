import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { acknowledgeAlertSchemas, alertsController, listAlertsSchemas } from './alerts.controller.js';

/**
 * The signed-in branch's alerts (#67). Read by those who act on stock or read its reports; acknowledged by those
 * who act on it (inventory.adjust, or batches.block for quarantine decisions).
 */
export function alertsRoutes(db: Queryable, guard: Guard): Router {
  const controller = alertsController(db);
  const act = authorize('inventory.adjust', 'batches.block', 'purchasing.manage');
  return Router()
    .get(
      '/alerts',
      guard(),
      authorize('inventory.adjust', 'batches.block', 'purchasing.manage', 'reports.stock', 'reports.all'),
      validate(listAlertsSchemas),
      controller.list,
    )
    .post('/alerts/:id/acknowledge', guard(), act, validate(acknowledgeAlertSchemas), controller.acknowledge);
}
