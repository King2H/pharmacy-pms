import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { profitabilityController, profitabilitySchemas, profitDocumentsSchemas } from './profitability.controller.js';
import { salesDocumentsSchemas, salesReportController, salesReportSchemas } from './salesReport.controller.js';

/**
 * The M7 reports (#8). The sales report: report and finance readers, and a seller for their own sales.
 * Profitability (#136): costs.view, as for the stock valuation, since every figure but revenue is a lot cost.
 */
export function reportsRoutes(db: Queryable, guard: Guard): Router {
  const sales = salesReportController(db);
  const profit = profitabilityController(db);
  const readCosts = authorize('costs.view');
  const readSales = authorize('finance.manage', 'reports.all', 'pos.sell');
  return Router()
    .get('/reports/sales', guard(), readSales, validate(salesReportSchemas), sales.report)
    .get('/reports/sales/documents', guard(), readSales, validate(salesDocumentsSchemas), sales.documents)
    .get('/reports/profitability', guard(), readCosts, validate(profitabilitySchemas), profit.report)
    .get('/reports/profitability/documents', guard(), readCosts, validate(profitDocumentsSchemas), profit.documents);
}
