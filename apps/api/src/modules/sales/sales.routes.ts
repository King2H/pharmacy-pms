import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { completeSaleSchemas, counterProductSchemas, getSaleSchemas, salesController } from './sales.controller.js';

/**
 * Counter sales (#87). `pos.sell` completes a sale in the seller's open shift and reads the branch's sales (receipts,
 * returns); `reports.all` reads them too. The counter screen (#88) reads what it sells with `pos.sell`.
 */
export function salesRoutes(db: Queryable, guard: Guard): Router {
  const sales = salesController(db);
  const sell = authorize('pos.sell');
  return Router()
    .get('/counter/settings', guard(), sell, sales.counterSettings)
    .get('/counter/products/:id', guard(), sell, validate(counterProductSchemas), sales.counterProduct)
    .post('/sales', guard(), sell, validate(completeSaleSchemas), sales.complete)
    .get('/sales/:id', guard(), authorize('pos.sell', 'reports.all'), validate(getSaleSchemas), sales.get);
}
