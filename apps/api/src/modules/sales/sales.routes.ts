import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelDispensingOrderSchemas,
  closeDaySchemas,
  completeSaleSchemas,
  counterProductSchemas,
  dayReportSchemas,
  dispensingOrderSchemas,
  getReceiptSchemas,
  getSaleReturnSchemas,
  getSaleSchemas,
  labelsSchemas,
  lateEntrySchemas,
  heldSaleSchemas,
  holdSaleSchemas,
  listDispensingOrdersSchemas,
  listHeldSalesSchemas,
  payDispensingOrderSchemas,
  prepareDispensingOrderSchemas,
  printLabelsSchemas,
  printReceiptSchemas,
  returnSaleSchemas,
  saleByNumberSchemas,
  salesController,
  verifyDispensingOrderSchemas,
  voidSaleSchemas,
} from './sales.controller.js';
import { batchSalesSchemas, saleTraceSchemas, traceController } from './trace.controller.js';

/**
 * Counter sales (#87). `pos.sell` completes a sale in the seller's open shift and reads the branch's sales (receipts,
 * returns); `reports.all` reads them too. The counter screen (#88) reads what it sells with `pos.sell`. A discount
 * above the seller's limit (#89) is approved at the terminal, its failed attempts counted by `limiter` like a sign-in.
 * A sale's receipt (#90) is read like the sale; printing it, again or not, needs `pos.sell`. Anyone who may sell holds,
 * recalls and removes the branch's held sales (#91). A sale is voided in its own open shift with `pos.void`, and
 * taken back, in part or whole, with `pos.return` (#92); both read the branch's sales to find the one they correct.
 * Customer credit and statements live with receivables (#128). A manager closes the business day with `day.close` (#94), once its shifts
 * are closed; its report is read by managers, finance and report readers.
 *
 * Dispensing orders (#113), where the counter works in two steps: anyone who may sell prepares one and takes payment
 * for it in their open shift; a pharmacist (rx.dispense, or rx.controlled) verifies it; sellers and pharmacists read
 * and cancel them.
 *
 * Dispensing labels (#115) of a sale or a verified dispensing order are read and printed by sellers and pharmacists
 * alike: whoever hands the medicine over sticks them on. A reprint is audited.
 *
 * Paper sales made while the server was down are entered afterwards with `sales.late_entry` (#164), in the
 * enterer's open shift.
 *
 * Batch trace both ways (#140) is read by those who read batches and by every-report readers: forward from a batch to
 * its sales (patients named only with patients.view, audited), backward from a sale to its batches and suppliers.
 */
export function salesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const sales = salesController(db, limiter);
  const sell = authorize('pos.sell');
  const readSales = authorize('pos.sell', 'pos.void', 'pos.return', 'reports.all');
  const readTrace = authorize('batches.block', 'inventory.adjust', 'reports.stock', 'reports.all');
  const trace = traceController(db);
  const orders = authorize('pos.sell', 'rx.dispense', 'rx.controlled');
  return Router()
    .get('/counter/settings', guard(), sell, sales.counterSettings)
    .get('/counter/products/:id', guard(), sell, validate(counterProductSchemas), sales.counterProduct)
    .post('/sales', guard(), sell, validate(completeSaleSchemas), sales.complete)
    .post('/sales/late-entries', guard(), authorize('sales.late_entry'), validate(lateEntrySchemas), sales.lateEntry)
    .get('/sales/by-number/:number', guard(), readSales, validate(saleByNumberSchemas), sales.byNumber)
    .get('/sales/:id', guard(), readSales, validate(getSaleSchemas), sales.get)
    .post('/sales/:id/void', guard(), authorize('pos.void'), validate(voidSaleSchemas), sales.void)
    .get('/sales/:id/receipt', guard(), readSales, validate(getReceiptSchemas), sales.receipt)
    .get('/sales/:id/trace', guard(), readTrace, validate(saleTraceSchemas), trace.saleTrace)
    .get('/batches/:id/sales', guard(), readTrace, validate(batchSalesSchemas), trace.batchSales)
    .post('/sales/:id/receipt/prints', guard(), sell, validate(printReceiptSchemas), sales.printReceipt)
    .get('/sales/:id/labels', guard(), orders, validate(labelsSchemas), sales.saleLabels)
    .post('/sales/:id/labels/prints', guard(), orders, validate(printLabelsSchemas), sales.printSaleLabels)
    .post('/sale-returns', guard(), authorize('pos.return'), validate(returnSaleSchemas), sales.return)
    .get('/sale-returns/:id', guard(), readSales, validate(getSaleReturnSchemas), sales.getReturn)
    .get(
      '/day-close',
      guard(),
      authorize('day.close', 'finance.manage', 'reports.all'),
      validate(dayReportSchemas),
      sales.dayReport,
    )
    .post('/day-close', guard(), authorize('day.close'), validate(closeDaySchemas), sales.closeDay)
    .post('/dispensing-orders', guard(), sell, validate(prepareDispensingOrderSchemas), sales.prepareOrder)
    .get('/dispensing-orders', guard(), orders, validate(listDispensingOrdersSchemas), sales.listOrders)
    .get('/dispensing-orders/:id', guard(), orders, validate(dispensingOrderSchemas), sales.getOrder)
    .post(
      '/dispensing-orders/:id/verify',
      guard(),
      authorize('rx.dispense', 'rx.controlled'),
      validate(verifyDispensingOrderSchemas),
      sales.verifyOrder,
    )
    .post('/dispensing-orders/:id/cancel', guard(), orders, validate(cancelDispensingOrderSchemas), sales.cancelOrder)
    .post('/dispensing-orders/:id/pay', guard(), sell, validate(payDispensingOrderSchemas), sales.payOrder)
    .get('/dispensing-orders/:id/labels', guard(), orders, validate(labelsSchemas), sales.orderLabels)
    .post('/dispensing-orders/:id/labels/prints', guard(), orders, validate(printLabelsSchemas), sales.printOrderLabels)
    .post('/held-sales', guard(), sell, validate(holdSaleSchemas), sales.hold)
    .get('/held-sales', guard(), sell, validate(listHeldSalesSchemas), sales.listHeld)
    .post('/held-sales/remove-stale', guard(), sell, sales.removeStaleHeld)
    .post('/held-sales/:id/recall', guard(), sell, validate(heldSaleSchemas), sales.recall)
    .delete('/held-sales/:id', guard(), sell, validate(heldSaleSchemas), sales.discardHeld);
}
