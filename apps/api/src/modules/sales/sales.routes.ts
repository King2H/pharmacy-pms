import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  closeDaySchemas,
  completeSaleSchemas,
  counterProductSchemas,
  customerCreditSchemas,
  customerStatementSchemas,
  dayReportSchemas,
  getReceiptSchemas,
  getSaleReturnSchemas,
  getSaleSchemas,
  heldSaleSchemas,
  holdSaleSchemas,
  listHeldSalesSchemas,
  printReceiptSchemas,
  returnSaleSchemas,
  saleByNumberSchemas,
  salesController,
  voidSaleSchemas,
} from './sales.controller.js';

/**
 * Counter sales (#87). `pos.sell` completes a sale in the seller's open shift and reads the branch's sales (receipts,
 * returns); `reports.all` reads them too. The counter screen (#88) reads what it sells with `pos.sell`. A discount
 * above the seller's limit (#89) is approved at the terminal, its failed attempts counted by `limiter` like a sign-in.
 * A sale's receipt (#90) is read like the sale; printing it, again or not, needs `pos.sell`. Anyone who may sell holds,
 * recalls and removes the branch's held sales (#91). A sale is voided in its own open shift with `pos.void`, and
 * taken back, in part or whole, with `pos.return` (#92); both read the branch's sales to find the one they correct.
 * A credit customer's balance and what they may still take (#93) are read by the counter and by finance; their
 * statement by finance and report readers. A manager closes the business day with `day.close` (#94), once its shifts
 * are closed; its report is read by managers, finance and report readers.
 */
export function salesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const sales = salesController(db, limiter);
  const sell = authorize('pos.sell');
  const readSales = authorize('pos.sell', 'pos.void', 'pos.return', 'reports.all');
  return Router()
    .get('/counter/settings', guard(), sell, sales.counterSettings)
    .get('/counter/products/:id', guard(), sell, validate(counterProductSchemas), sales.counterProduct)
    .post('/sales', guard(), sell, validate(completeSaleSchemas), sales.complete)
    .get('/sales/by-number/:number', guard(), readSales, validate(saleByNumberSchemas), sales.byNumber)
    .get('/sales/:id', guard(), readSales, validate(getSaleSchemas), sales.get)
    .post('/sales/:id/void', guard(), authorize('pos.void'), validate(voidSaleSchemas), sales.void)
    .get('/sales/:id/receipt', guard(), readSales, validate(getReceiptSchemas), sales.receipt)
    .post('/sales/:id/receipt/prints', guard(), sell, validate(printReceiptSchemas), sales.printReceipt)
    .post('/sale-returns', guard(), authorize('pos.return'), validate(returnSaleSchemas), sales.return)
    .get('/sale-returns/:id', guard(), readSales, validate(getSaleReturnSchemas), sales.getReturn)
    .get(
      '/customers/:id/credit',
      guard(),
      authorize('pos.sell', 'finance.manage', 'reports.all'),
      validate(customerCreditSchemas),
      sales.customerCredit,
    )
    .get(
      '/customers/:id/statement',
      guard(),
      authorize('finance.manage', 'reports.all'),
      validate(customerStatementSchemas),
      sales.customerStatement,
    )
    .get(
      '/day-close',
      guard(),
      authorize('day.close', 'finance.manage', 'reports.all'),
      validate(dayReportSchemas),
      sales.dayReport,
    )
    .post('/day-close', guard(), authorize('day.close'), validate(closeDaySchemas), sales.closeDay)
    .post('/held-sales', guard(), sell, validate(holdSaleSchemas), sales.hold)
    .get('/held-sales', guard(), sell, validate(listHeldSalesSchemas), sales.listHeld)
    .post('/held-sales/remove-stale', guard(), sell, sales.removeStaleHeld)
    .post('/held-sales/:id/recall', guard(), sell, validate(heldSaleSchemas), sales.recall)
    .delete('/held-sales/:id', guard(), sell, validate(heldSaleSchemas), sales.discardHeld);
}
