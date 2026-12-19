import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelGoodsReceiptSchemas,
  createGoodsReceiptSchemas,
  goodsReceiptSchemas,
  goodsReceiptsController,
  listGoodsReceiptsSchemas,
  postGoodsReceiptSchemas,
  productPurchaseCostsSchemas,
  purchaseHistorySchemas,
  purchaseSummarySchemas,
  updateGoodsReceiptSchemas,
} from './goodsReceipts.controller.js';
import {
  cancelPurchaseOrderSchemas,
  createPurchaseOrderSchemas,
  listPurchaseOrdersSchemas,
  purchaseOrderSchemas,
  purchaseOrdersController,
  updatePurchaseOrderSchemas,
} from './purchaseOrders.controller.js';
import {
  createSupplierReturnSchemas,
  listSupplierReturnsSchemas,
  returnableStockSchemas,
  supplierReturnSchemas,
  supplierReturnsController,
} from './supplierReturns.controller.js';

/**
 * Purchase orders (#52) and goods receipts (#53) of the signed-in branch: purchasing manages them; finance reads
 * them, to match supplier invoices. Purchase history and costs (#55), and the
 * purchases summary by supplier or product (#140), are also read with costs.view. Returns to
 * suppliers (#68) are made with purchasing.manage and read with it, finance.manage, reports.stock or reports.all.
 * The branch always comes from the session.
 */
export function purchasingRoutes(db: Queryable, guard: Guard): Router {
  const orders = purchaseOrdersController(db);
  const receipts = goodsReceiptsController(db);
  const read = authorize('purchasing.manage', 'finance.manage');
  const manage = authorize('purchasing.manage');
  const history = authorize('purchasing.manage', 'finance.manage', 'costs.view');
  const returns = supplierReturnsController(db);
  const readReturns = authorize('purchasing.manage', 'finance.manage', 'reports.stock', 'reports.all');
  return Router()
    .get('/purchase-orders', guard(), read, validate(listPurchaseOrdersSchemas), orders.list)
    .get('/purchase-orders/suggestions', guard(), manage, orders.suggestions)
    .get('/purchase-orders/:id', guard(), read, validate(purchaseOrderSchemas), orders.get)
    .post('/purchase-orders', guard(), manage, validate(createPurchaseOrderSchemas), orders.create)
    .put('/purchase-orders/:id', guard(), manage, validate(updatePurchaseOrderSchemas), orders.update)
    .post('/purchase-orders/:id/send', guard(), manage, validate(purchaseOrderSchemas), orders.send)
    .post('/purchase-orders/:id/cancel', guard(), manage, validate(cancelPurchaseOrderSchemas), orders.cancel)
    .post('/purchase-orders/:id/close', guard(), manage, validate(purchaseOrderSchemas), orders.close)
    .get('/purchase-history', guard(), history, validate(purchaseHistorySchemas), receipts.history)
    .get('/purchase-summary', guard(), history, validate(purchaseSummarySchemas), receipts.summary)
    .get('/products/:id/purchase-costs', guard(), history, validate(productPurchaseCostsSchemas), receipts.productCosts)
    .get('/goods-receipts', guard(), read, validate(listGoodsReceiptsSchemas), receipts.list)
    .get('/goods-receipts/:id', guard(), read, validate(goodsReceiptSchemas), receipts.get)
    .post('/goods-receipts', guard(), manage, validate(createGoodsReceiptSchemas), receipts.create)
    .put('/goods-receipts/:id', guard(), manage, validate(updateGoodsReceiptSchemas), receipts.update)
    .post('/goods-receipts/:id/post', guard(), manage, validate(postGoodsReceiptSchemas), receipts.post)
    .post('/goods-receipts/:id/cancel', guard(), manage, validate(cancelGoodsReceiptSchemas), receipts.cancel)
    .get('/supplier-returns', guard(), readReturns, validate(listSupplierReturnsSchemas), returns.list)
    .get('/supplier-returns/returnable', guard(), manage, validate(returnableStockSchemas), returns.returnable)
    .get('/supplier-returns/:id', guard(), readReturns, validate(supplierReturnSchemas), returns.get)
    .post('/supplier-returns', guard(), manage, validate(createSupplierReturnSchemas), returns.create);
}
