import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { IMPORT_BODY_LIMIT } from '../../lib/limits.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  getStockLevelSchemas,
  inventoryController,
  openingStockSchemas,
  setStockLevelSchemas,
  stockOnHandSchemas,
} from './inventory.controller.js';

/**
 * Branch inventory (#40 onwards). Everything belongs to the signed-in branch: the branch is never taken from the
 * request. Every signed-in user reads stock levels and stock on hand (costs only with costs.view); catalogue
 * managers set stock levels; opening stock needs inventory.adjust.
 */
export function inventoryRoutes(db: Queryable, guard: Guard): Router {
  const inventory = inventoryController(db);
  const adjust = authorize('inventory.adjust');
  // An import's rows are read only once the session and permission are checked.
  const importBody = express.json({ limit: IMPORT_BODY_LIMIT });
  return Router()
    .get('/products/:id/stock-level', guard(), validate(getStockLevelSchemas), inventory.getStockLevel)
    .put(
      '/products/:id/stock-level',
      guard(),
      authorize('catalog.manage'),
      validate(setStockLevelSchemas),
      inventory.setStockLevel,
    )
    .get('/products/:id/stock', guard(), validate(stockOnHandSchemas), inventory.stockOnHand)
    .get('/opening-stock', guard(), authorize('inventory.adjust', 'reports.stock'), inventory.listOpeningStock)
    .post(
      '/imports/opening-stock/check',
      guard(),
      adjust,
      importBody,
      validate(openingStockSchemas),
      inventory.checkOpeningStock,
    )
    .post(
      '/imports/opening-stock',
      guard(),
      adjust,
      importBody,
      validate(openingStockSchemas),
      inventory.postOpeningStock,
    );
}
