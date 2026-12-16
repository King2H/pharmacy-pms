import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { documentsSchemas, pnlController, reportSchemas } from './pnl.controller.js';

/** The management P&L (#130): finance and report readers; the lines from lot costs need costs.view too. */
export function pnlRoutes(db: Queryable, guard: Guard): Router {
  const c = pnlController(db);
  const read = authorize('finance.manage', 'reports.all');
  return Router()
    .get('/profit-and-loss', guard(), read, validate(reportSchemas), c.report)
    .get('/profit-and-loss/documents', guard(), read, validate(documentsSchemas), c.documents);
}
