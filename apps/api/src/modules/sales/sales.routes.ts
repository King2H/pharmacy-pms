import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  completeSaleSchemas,
  counterProductSchemas,
  getReceiptSchemas,
  getSaleSchemas,
  heldSaleSchemas,
  holdSaleSchemas,
  listHeldSalesSchemas,
  printReceiptSchemas,
  salesController,
} from './sales.controller.js';

/**
 * Counter sales (#87). `pos.sell` completes a sale in the seller's open shift and reads the branch's sales (receipts,
 * returns); `reports.all` reads them too. The counter screen (#88) reads what it sells with `pos.sell`. A discount
 * above the seller's limit (#89) is approved at the terminal, its failed attempts counted by `limiter` like a sign-in.
 * A sale's receipt (#90) is read like the sale; printing it, again or not, needs `pos.sell`. Anyone who may sell holds,
 * recalls and removes the branch's held sales (#91).
 */
export function salesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const sales = salesController(db, limiter);
  const sell = authorize('pos.sell');
  return Router()
    .get('/counter/settings', guard(), sell, sales.counterSettings)
    .get('/counter/products/:id', guard(), sell, validate(counterProductSchemas), sales.counterProduct)
    .post('/sales', guard(), sell, validate(completeSaleSchemas), sales.complete)
    .get('/sales/:id', guard(), authorize('pos.sell', 'reports.all'), validate(getSaleSchemas), sales.get)
    .get(
      '/sales/:id/receipt',
      guard(),
      authorize('pos.sell', 'reports.all'),
      validate(getReceiptSchemas),
      sales.receipt,
    )
    .post('/sales/:id/receipt/prints', guard(), sell, validate(printReceiptSchemas), sales.printReceipt)
    .post('/held-sales', guard(), sell, validate(holdSaleSchemas), sales.hold)
    .get('/held-sales', guard(), sell, validate(listHeldSalesSchemas), sales.listHeld)
    .post('/held-sales/remove-stale', guard(), sell, sales.removeStaleHeld)
    .post('/held-sales/:id/recall', guard(), sell, validate(heldSaleSchemas), sales.recall)
    .delete('/held-sales/:id', guard(), sell, validate(heldSaleSchemas), sales.discardHeld);
}
