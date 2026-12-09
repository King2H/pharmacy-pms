import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { auditController, listAuditEventSchemas } from './audit.controller.js';

export function auditRoutes(db: Queryable, guard: Guard): Router {
  const controller = auditController(db);
  return Router().get(
    '/audit-events',
    guard(),
    authorize('audit.view'),
    validate(listAuditEventSchemas),
    controller.list,
  );
}
