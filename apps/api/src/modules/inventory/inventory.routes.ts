import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { IMPORT_BODY_LIMIT } from '../../lib/limits.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createStockAdjustmentSchemas,
  listStockAdjustmentsSchemas,
  stockAdjustmentSchemas,
  stockAdjustmentsController,
} from './adjustments.controller.js';
import {
  batchCorrectionSchemas,
  batchCorrectionsController,
  createBatchCorrectionSchemas,
} from './batchCorrections.controller.js';
import {
  batchesController,
  batchSchemas,
  changeBatchStatusSchemas,
  createRecallSchemas,
  listBatchesSchemas,
  listRecallsSchemas,
  recallSchemas,
} from './batches.controller.js';
import {
  createStockCountSchemas,
  listStockCountsSchemas,
  recordStockCountSchemas,
  stockCountLinesSchemas,
  controlledSignOffSchemas,
  stockCountReasonSchemas,
  stockCountSchemas,
  stockCountsController,
} from './counts.controller.js';
import type { DocumentRefLookups } from './documentRefs.js';
import {
  createDisposalSchemas,
  disposalSchemas,
  disposalsController,
  listDisposalsSchemas,
} from './disposals.controller.js';
import { expiryCalendarSchemas, expiryController, expiryReportSchemas } from './expiry.controller.js';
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
import { slowStockSchemas, stockMovementsSchemas, stockReportsController } from './stockReports.controller.js';
import { stockValuationSchemas, valuationController } from './valuation.controller.js';

/**
 * Branch inventory (#40 onwards). Everything belongs to the signed-in branch: the branch is never taken from the
 * request. Every signed-in user reads stock levels and stock on hand (costs only with costs.view); catalogue
 * managers set stock levels; opening stock needs inventory.adjust. Stock transfers (#63) are read with
 * inventory.adjust or reports.stock and made with inventory.adjust; taking stock out of quarantine also needs
 * batches.block, which the service checks since it depends on the locations. Batches and recalls (#64) are read
 * with batches.block, inventory.adjust or reports.stock; blocking, unblocking and recalling need batches.block.
 * Batch corrections (#167) are made with batches.correct and read with it or what reads batches.
 * Stock adjustments (#65) are read with inventory.adjust, inventory.adjust_approve or reports.stock and posted
 * with inventory.adjust; above the user's limit the request carries a second user's approval, checked against
 * `limiter` like a sign-in. Stock counts (#66) are read like adjustments; started, counted and submitted with
 * inventory.adjust, sent back and posted with inventory.adjust_approve, and cancelled with either (a submitted one
 * only by a reviewer, which the service checks). The near-expiry list and the expiry calendar (#67) are read with
 * reports.stock, reports.all, inventory.adjust or batches.block, worth at cost only with costs.view. Stock in Quarantine (#68) is read with inventory.dispose, purchasing.manage,
 * batches.block, reports.stock or reports.all; disposals are read with inventory.dispose, reports.stock or
 * reports.all and recorded with inventory.dispose. The stock valuation at cost (#69) is read with costs.view.
 * The movement history and slow-moving stock (#137) are read with reports.stock, reports.all or inventory.adjust,
 * with costs only for costs.view.
 * `lookups` name the documents of other modules in the batch trace.
 */
export function inventoryRoutes(
  db: Queryable,
  guard: Guard,
  options: { limiter: AttemptLimiter; lookups?: DocumentRefLookups },
): Router {
  const inventory = inventoryController(db);
  const adjustments = stockAdjustmentsController(db, options.limiter);
  const readAdjustments = authorize('inventory.adjust', 'inventory.adjust_approve', 'reports.stock');
  // A pharmacist who signs off controlled medicines reads the count they sign (#114).
  const readCounts = authorize('inventory.adjust', 'inventory.adjust_approve', 'reports.stock', 'rx.controlled');
  const transfers = stockTransfersController(db);
  const readTransfers = authorize('inventory.adjust', 'reports.stock');
  const batches = batchesController(db, options.lookups ?? {});
  const readBatches = authorize('batches.block', 'inventory.adjust', 'reports.stock');
  const corrections = batchCorrectionsController(db);
  const correct = authorize('batches.correct');
  const readCorrections = authorize('batches.correct', 'batches.block', 'inventory.adjust', 'reports.stock');
  const counts = stockCountsController(db);
  const expiry = expiryController(db);
  const readExpiry = authorize('reports.stock', 'reports.all', 'inventory.adjust', 'batches.block');
  const disposals = disposalsController(db, options.lookups ?? {});
  const readQuarantine = authorize(
    'inventory.dispose',
    'purchasing.manage',
    'batches.block',
    'reports.stock',
    'reports.all',
  );
  const readDisposals = authorize('inventory.dispose', 'reports.stock', 'reports.all');
  const valuation = valuationController(db);
  const stockReports = stockReportsController(db, options.lookups ?? {});
  const readStockReports = authorize('reports.stock', 'reports.all', 'inventory.adjust');
  const review = authorize('inventory.adjust_approve');
  const decide = authorize('batches.block');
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
    .post('/stock-transfers/:id/cancel', guard(), adjust, validate(cancelStockTransferSchemas), transfers.cancel)
    .get('/stock-adjustments', guard(), readAdjustments, validate(listStockAdjustmentsSchemas), adjustments.list)
    .get('/stock-adjustments/:id', guard(), readAdjustments, validate(stockAdjustmentSchemas), adjustments.get)
    .post('/stock-adjustments', guard(), adjust, validate(createStockAdjustmentSchemas), adjustments.create)
    .get('/stock-counts', guard(), readCounts, validate(listStockCountsSchemas), counts.list)
    .get('/stock-counts/:id', guard(), readCounts, validate(stockCountSchemas), counts.get)
    .get('/stock-counts/:id/lines', guard(), readCounts, validate(stockCountLinesSchemas), counts.lines)
    .post('/stock-counts', guard(), adjust, validate(createStockCountSchemas), counts.create)
    .put('/stock-counts/:id/lines', guard(), adjust, validate(recordStockCountSchemas), counts.record)
    .post('/stock-counts/:id/submit', guard(), adjust, validate(stockCountSchemas), counts.submit)
    .post('/stock-counts/:id/reopen', guard(), review, validate(stockCountReasonSchemas), counts.reopen)
    .post(
      '/stock-counts/:id/controlled-sign-off',
      guard(),
      authorize('rx.controlled'),
      validate(controlledSignOffSchemas),
      counts.signOff,
    )
    .post('/stock-counts/:id/post', guard(), review, validate(stockCountSchemas), counts.post)
    .post(
      '/stock-counts/:id/cancel',
      guard(),
      readAdjustments,
      authorize('inventory.adjust', 'inventory.adjust_approve'),
      validate(stockCountReasonSchemas),
      counts.cancel,
    )
    .get('/batches', guard(), readBatches, validate(listBatchesSchemas), batches.list)
    .get('/batches/:id', guard(), readBatches, validate(batchSchemas), batches.get)
    .post('/batches/:id/block', guard(), decide, validate(changeBatchStatusSchemas), batches.block)
    .post('/batches/:id/unblock', guard(), decide, validate(changeBatchStatusSchemas), batches.unblock)
    .get('/recalls', guard(), readBatches, validate(listRecallsSchemas), batches.listRecalls)
    .get('/recalls/:id', guard(), readBatches, validate(recallSchemas), batches.getRecall)
    .post('/recalls', guard(), decide, validate(createRecallSchemas), batches.createRecall)
    .get('/batch-corrections/:id', guard(), readCorrections, validate(batchCorrectionSchemas), corrections.get)
    .post('/batch-corrections', guard(), correct, validate(createBatchCorrectionSchemas), corrections.create)
    .get('/expiry', guard(), readExpiry, validate(expiryReportSchemas), expiry.report)
    .get('/expiry/calendar', guard(), readExpiry, validate(expiryCalendarSchemas), expiry.calendar)
    .get('/quarantine-stock', guard(), readQuarantine, disposals.quarantine)
    .get('/disposals', guard(), readDisposals, validate(listDisposalsSchemas), disposals.list)
    .get('/disposals/:id', guard(), readDisposals, validate(disposalSchemas), disposals.get)
    .post('/disposals', guard(), authorize('inventory.dispose'), validate(createDisposalSchemas), disposals.create)
    .get('/stock-valuation', guard(), authorize('costs.view'), validate(stockValuationSchemas), valuation.valuation)
    .get('/stock-movements', guard(), readStockReports, validate(stockMovementsSchemas), stockReports.movements)
    .get('/slow-stock', guard(), readStockReports, validate(slowStockSchemas), stockReports.slowStock);
}
