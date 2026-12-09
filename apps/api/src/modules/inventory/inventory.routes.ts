import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { getStockLevelSchemas, inventoryController, setStockLevelSchemas } from './inventory.controller.js';

/**
 * Branch inventory (#40 onwards). Stock levels belong to the signed-in branch: the branch is never taken from
 * the request. Every signed-in user reads them; catalogue managers set them.
 */
export function inventoryRoutes(db: Queryable, guard: Guard): Router {
  const inventory = inventoryController(db);
  return Router()
    .get('/products/:id/stock-level', guard(), validate(getStockLevelSchemas), inventory.getStockLevel)
    .put(
      '/products/:id/stock-level',
      guard(),
      authorize('catalog.manage'),
      validate(setStockLevelSchemas),
      inventory.setStockLevel,
    );
}
