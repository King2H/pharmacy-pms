import { ExpiryCalendarQuerySchema, ExpiryReportQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { expiryCalendar, expiryReport } from './expiry.service.js';

export const expiryReportSchemas = { query: ExpiryReportQuerySchema };
export const expiryCalendarSchemas = { query: ExpiryCalendarQuerySchema };

export function expiryController(db: Queryable) {
  const context = (req: Request) => {
    const session = signedIn(req);
    return { branchId: session.branch.id, withCost: session.permissions.includes('costs.view') };
  };
  return {
    async report(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, expiryReportSchemas);
      res.json(await expiryReport(db, { ...context(req), query }));
    },

    async calendar(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, expiryCalendarSchemas);
      res.json(await expiryCalendar(db, { ...context(req), query }));
    },
  };
}
