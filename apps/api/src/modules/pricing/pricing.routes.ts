import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelPriceSchemas,
  listPricesSchemas,
  pricingController,
  setCapSchemas,
  setPriceSchemas,
} from './pricing.controller.js';

/**
 * Selling prices and markup caps (#40). Every signed-in user reads prices (the counter needs them); setting
 * them, and the caps, needs prices.change, which catalogue managers do not have by default.
 */
export function pricingRoutes(db: Queryable, guard: Guard): Router {
  const pricing = pricingController(db);
  const change = authorize('prices.change');
  return Router()
    .get('/products/:id/prices', guard(), validate(listPricesSchemas), pricing.listPrices)
    .post('/products/:id/units/:unitId/prices', guard(), change, validate(setPriceSchemas), pricing.setPrice)
    .post('/products/:id/prices/:priceId/cancel', guard(), change, validate(cancelPriceSchemas), pricing.cancelPrice)
    .get('/markup-caps', guard(), change, pricing.listCaps)
    .put('/markup-caps/:categoryId', guard(), change, validate(setCapSchemas), pricing.setCap);
}
