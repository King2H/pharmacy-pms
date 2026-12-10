import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelPurchaseOrderSchemas,
  createPurchaseOrderSchemas,
  listPurchaseOrdersSchemas,
  purchaseOrderSchemas,
  purchaseOrdersController,
  updatePurchaseOrderSchemas,
} from './purchaseOrders.controller.js';

/**
 * Purchase orders of the signed-in branch (#52): purchasing manages them; finance reads them, to match supplier
 * invoices. The branch always comes from the session.
 */
export function purchasingRoutes(db: Queryable, guard: Guard): Router {
  const orders = purchaseOrdersController(db);
  const read = authorize('purchasing.manage', 'finance.manage');
  const manage = authorize('purchasing.manage');
  return Router()
    .get('/purchase-orders', guard(), read, validate(listPurchaseOrdersSchemas), orders.list)
    .get('/purchase-orders/suggestions', guard(), manage, orders.suggestions)
    .get('/purchase-orders/:id', guard(), read, validate(purchaseOrderSchemas), orders.get)
    .post('/purchase-orders', guard(), manage, validate(createPurchaseOrderSchemas), orders.create)
    .put('/purchase-orders/:id', guard(), manage, validate(updatePurchaseOrderSchemas), orders.update)
    .post('/purchase-orders/:id/send', guard(), manage, validate(purchaseOrderSchemas), orders.send)
    .post('/purchase-orders/:id/cancel', guard(), manage, validate(cancelPurchaseOrderSchemas), orders.cancel)
    .post('/purchase-orders/:id/close', guard(), manage, validate(purchaseOrderSchemas), orders.close);
}
