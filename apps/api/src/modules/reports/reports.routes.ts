import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { salesDocumentsSchemas, salesReportController, salesReportSchemas } from './salesReport.controller.js';

/** The M7 reports (#8). The sales report: report and finance readers, and a seller for their own sales. */
export function reportsRoutes(db: Queryable, guard: Guard): Router {
  const sales = salesReportController(db);
  const readSales = authorize('finance.manage', 'reports.all', 'pos.sell');
  return Router()
    .get('/reports/sales', guard(), readSales, validate(salesReportSchemas), sales.report)
    .get('/reports/sales/documents', guard(), readSales, validate(salesDocumentsSchemas), sales.documents);
}
