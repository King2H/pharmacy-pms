import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  scheduleRateSchemas,
  scheduleRegimeSchemas,
  summarySchemas,
  taxController,
  withdrawSchemas,
} from './tax.controller.js';

/**
 * Tax regimes and dated rates (#129), organization-wide. Administrators (settings.manage) read and change them, each
 * change with a second administrator's approval; finance and auditors read them too. The summary is for finance and
 * auditors.
 */
export function taxRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const c = taxController(db, limiter);
  const read = authorize('settings.manage', 'finance.manage', 'reports.all');
  const manage = authorize('settings.manage');
  const report = authorize('finance.manage', 'reports.all');
  return Router()
    .get('/tax/configuration', guard(), read, c.configuration)
    .post('/tax/regimes', guard(), manage, validate(scheduleRegimeSchemas), c.scheduleRegime)
    .post('/tax/regimes/:id/withdraw', guard(), manage, validate(withdrawSchemas), c.withdrawRegime)
    .post('/tax/rates', guard(), manage, validate(scheduleRateSchemas), c.scheduleRate)
    .post('/tax/rates/:id/withdraw', guard(), manage, validate(withdrawSchemas), c.withdrawRate)
    .get('/tax/summary', guard(), report, validate(summarySchemas), c.summary);
}
