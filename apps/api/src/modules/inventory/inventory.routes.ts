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
import {
  cancelStockTransferSchemas,
  createStockTransferSchemas,
  listStockTransfersSchemas,
  stockTransferSchemas,
  stockTransfersController,
  updateStockTransferSchemas,
} from './transfers.controller.js';

/**
 * Branch inventory (#40 onwards). Everything belongs to the signed-in branch: the branch is never taken from the
 * request. Every signed-in user reads stock levels and stock on hand (costs only with costs.view); catalogue
 * managers set stock levels; opening stock needs inventory.adjust. Stock transfers (#63) are read with
 * inventory.adjust or reports.stock and made with inventory.adjust; taking stock out of quarantine also needs
 * batches.block, which the service checks since it depends on the locations.
 */
export function inventoryRoutes(db: Queryable, guard: Guard): Router {
  const inventory = inventoryController(db);
  const transfers = stockTransfersController(db);
  const readTransfers = authorize('inventory.adjust', 'reports.stock');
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
    )
    .get('/stock-transfers', guard(), readTransfers, validate(listStockTransfersSchemas), transfers.list)
    .get('/stock-transfers/:id', guard(), readTransfers, validate(stockTransferSchemas), transfers.get)
    .post('/stock-transfers', guard(), adjust, validate(createStockTransferSchemas), transfers.create)
    .put('/stock-transfers/:id', guard(), adjust, validate(updateStockTransferSchemas), transfers.update)
    .post('/stock-transfers/:id/post', guard(), adjust, validate(stockTransferSchemas), transfers.post)
    .post('/stock-transfers/:id/cancel', guard(), adjust, validate(cancelStockTransferSchemas), transfers.cancel);
}
