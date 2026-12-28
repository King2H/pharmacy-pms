import express, { Router } from 'express';
import type { Logger } from 'pino';
import type { Queryable } from '../../db/tx.js';
import { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { cspReportSchemas, systemController } from './system.controller.js';

/** Reports logged per computer and minute (#181); a page that breaks the policy sends one per violation. */
export const CSP_REPORT_LIMIT = { maxFailures: 30, windowSeconds: 60 };

/** Browsers send reports in their own media types, which the API's JSON reader skips. */
const reportBody = express.json({
  type: ['application/csp-report', 'application/reports+json', 'application/json'],
  limit: '16kb',
});

/** Addresses, middleware and controller only. The status (#155) is for those who look after backups. */
export function systemRoutes(db: Queryable, guard: Guard, log: Logger): Router {
  const controller = systemController(db, log, new AttemptLimiter(CSP_REPORT_LIMIT));
  return (
    Router()
      .get('/system/clock', controller.clock)
      .get('/system/status', guard(), authorize('backups.manage'), controller.status)
      // No session: a browser reports before anyone signs in, and with no cookie a report cannot be forged in a user's name.
      .post('/csp-reports', reportBody, validate(cspReportSchemas), controller.cspReport)
  );
}
