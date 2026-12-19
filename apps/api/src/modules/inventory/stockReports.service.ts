import {
  businessDate,
  daysBetween,
  MAX_MOVEMENT_ROWS,
  type SlowStock,
  type SlowStockQuery,
  type StockMovements,
  type StockMovementsQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { findBranch } from '../organization/index.js';
import { readSetting } from '../settings/index.js';
import { documentRefs, type DocumentRefLookups } from './documentRefs.js';
import { slowStock, withRunningBalance } from './stockReports.policy.js';
import {
  findLocationRef,
  findLotRef,
  findMovements,
  findMovementTotals,
  findProductRef,
  findProductSales,
} from './stockReports.repository.js';
import { findValuedLots } from './valuation.repository.js';

/** Who reads a stock report: their branch, and whether they see costs (costs.view). */
export interface StockReader {
  branch: { id: string; code: string; nameEn: string; nameAm: string };
  withCost: boolean;
}

/**
 * Use case: one product's movements in a period (#137, FR-RPT-2), or one lot's, at one location or all, with the
 * balance before the period and after each movement, read from the stock ledger. With the period ending today, the
 * closing balance is the stock on hand.
 */
export async function getStockMovements(
  db: Queryable,
  lookups: DocumentRefLookups,
  reader: StockReader,
  query: StockMovementsQuery,
): Promise<StockMovements> {
  const branchId = query.scope === 'branch' ? reader.branch.id : null;
  const product = await findProductRef(db, query.productId);
  if (!product) throw new NotFoundError('Product not found');
  const lot = query.lotId ? await findLotRef(db, query.lotId) : null;
  if (lot === undefined || (lot && lot.productId !== product.id)) throw new NotFoundError('Lot not found');
  const location = query.locationId ? await findLocationRef(db, query.locationId) : null;
  if (location === undefined || (location && branchId !== null && location.branchId !== branchId)) {
    throw new NotFoundError('Location not found');
  }
  const filter = {
    productId: product.id,
    lotId: lot?.id ?? null,
    locationId: location?.id ?? null,
    branchId,
    from: query.from,
    to: query.to,
  };
  const totals = await findMovementTotals(db, filter);
  const movements = await findMovements(db, filter, MAX_MOVEMENT_ROWS + 1);
  const listed = movements.slice(0, MAX_MOVEMENT_ROWS);
  const refOf = await documentRefs(
    db,
    lookups,
    listed.map((m) => ({ docType: m.docType, docId: m.docId })),
  );
  const rows = withRunningBalance(totals.opening, listed, reader.withCost);
  return {
    from: query.from,
    to: query.to,
    scope: query.scope,
    branch: branchId === null ? null : reader.branch,
    product,
    lot: lot
      ? { id: lot.id, batchNo: lot.batchNo, expiryDate: lot.expiryDate, expiryPrecision: lot.expiryPrecision }
      : null,
    location: location
      ? { id: location.id, nameEn: location.nameEn, nameAm: location.nameAm, kind: location.kind }
      : null,
    costsShown: reader.withCost,
    ...totals,
    closing: totals.opening + totals.totalIn - totals.totalOut,
    rows: rows.map((row, i) => {
      const m = listed[i] as (typeof listed)[number];
      return { ...row, document: refOf({ docType: m.docType, docId: m.docId }) };
    }),
    truncated: movements.length > MAX_MOVEMENT_ROWS,
  };
}

/**
 * Use case: slow-moving and dead stock (#137, FR-RPT-2): what is held at the close of the period, valued as the
 * stock valuation values it, that has gone too long without a sale or sold too little of it in the period. A period
 * that runs past today (this month) ends today: stock cannot be held, or go unsold, in days still to come.
 */
export async function getSlowStock(
  db: Queryable,
  reader: StockReader,
  query: SlowStockQuery,
  now: Date = new Date(),
): Promise<SlowStock> {
  const branchId = query.scope === 'branch' ? reader.branch.id : null;
  const branch = await findBranch(db, reader.branch.id);
  if (!branch) throw new Error(`The signed-in branch ${reader.branch.id} does not exist`);
  const today = businessDate(now, branch.timeZone);
  const to = query.to < today ? query.to : today;
  const from = query.from < to ? query.from : to;
  const [days, salesShare] = await Promise.all([
    query.days ?? readSetting(db, 'reports.slow_stock_days', reader.branch.id),
    readSetting(db, 'reports.slow_stock_sales_share', reader.branch.id),
  ]);
  const lots = await findValuedLots(db, branchId, { asOf: to });
  const productIds = [...new Set(lots.map((l) => l.product.id))];
  const sales = await findProductSales(db, productIds, { branchId, from, to });
  const report = slowStock(lots, sales, {
    to,
    periodDays: daysBetween(from, to) + 1,
    days,
    salesShare,
    withCost: reader.withCost,
  });
  return {
    from,
    to,
    scope: query.scope,
    branch: branchId === null ? null : reader.branch,
    days,
    salesShare,
    costsShown: reader.withCost,
    ...report,
  };
}
