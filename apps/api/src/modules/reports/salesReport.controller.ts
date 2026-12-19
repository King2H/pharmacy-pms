import { SalesReportDocumentsQuerySchema, SalesReportQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getSalesReport, getSalesReportDocuments, type SalesReader } from './salesReport.service.js';

export const salesReportSchemas = { query: SalesReportQuerySchema };
export const salesDocumentsSchemas = { query: SalesReportDocumentsQuerySchema };

export function salesReportController(db: Queryable) {
  const readerOf = (req: Request): SalesReader => {
    const { user, branch, permissions } = signedIn(req);
    return { userId: user.id, branch, permissions };
  };
  return {
    async report(req: Request, res: Response): Promise<void> {
      res.json(await getSalesReport(db, readerOf(req), valid(req, salesReportSchemas).query));
    },

    async documents(req: Request, res: Response): Promise<void> {
      res.json(await getSalesReportDocuments(db, readerOf(req), valid(req, salesDocumentsSchemas).query));
    },
  };
}
