import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelPriceSchemas,
  keepPricesSchemas,
  listPricesSchemas,
  productCostSchemas,
  pricingController,
  setCapSchemas,
  setPriceSchemas,
} from './pricing.controller.js';

/**
 * Selling prices and markup caps (#40). Every signed-in user reads prices (the counter needs them); setting
 * them, and the caps, needs prices.change, which catalogue managers do not have by default. Costs are read with
 * prices.change or costs.view; the review of prices after a cost change (#55) is for prices.change.
 */
export function pricingRoutes(db: Queryable, guard: Guard): Router {
  const pricing = pricingController(db);
  const change = authorize('prices.change');
  const costs = authorize('prices.change', 'costs.view');
  return Router()
    .get('/products/:id/prices', guard(), validate(listPricesSchemas), pricing.listPrices)
    .post('/products/:id/units/:unitId/prices', guard(), change, validate(setPriceSchemas), pricing.setPrice)
    .post('/products/:id/prices/:priceId/cancel', guard(), change, validate(cancelPriceSchemas), pricing.cancelPrice)
    .get('/products/:id/cost', guard(), costs, validate(productCostSchemas), pricing.productCost)
    .get('/price-reviews', guard(), change, pricing.listReviews)
    .post('/products/:id/price-review', guard(), change, validate(keepPricesSchemas), pricing.keepPrices)
    .get('/markup-caps', guard(), change, pricing.listCaps)
    .put('/markup-caps/:categoryId', guard(), change, validate(setCapSchemas), pricing.setCap);
}
