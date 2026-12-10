import {
  COST_TREND_LENGTH,
  Money,
  costChangePercent,
  type CostPoint,
  type ProductPurchaseCosts,
  type PurchaseHistoryLine,
  type PurchaseHistoryQuery,
  type PurchaseHistoryResponse,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { productExists } from '../catalogue/index.js';
import { plannedLots } from './goodsReceipt.policy.js';
import { findPaidPurchases, findPurchaseLines, type PurchaseRow } from './purchaseHistory.repository.js';

/**
 * The cost of one base unit of the line's paid lot, as posting made it: the bonus spread over it unless it was kept
 * apart as a lot at no cost (the setting at the time of posting decided, and the line remembers which).
 */
export const paidBaseUnitCost = (row: PurchaseRow): string =>
  (plannedLots({ ...row, factor: row.unit.factor, bonusDilutes: !row.bonusKeptApart })[0] as { baseUnitCost: string })
    .baseUnitCost;

const historyLine = (row: PurchaseRow): PurchaseHistoryLine => ({
  receiptId: row.receiptId,
  receiptNumber: row.receiptNumber,
  postedDate: row.postedDate,
  supplier: row.supplier,
  product: row.product,
  unit: row.unit,
  batchNo: row.batchNo,
  expiryDate: row.expiryDate,
  paidQty: row.paidQty,
  bonusQty: row.bonusQty,
  unitCost: row.unitCost,
  lineTotal: row.lineTotal,
  baseUnitCost: paidBaseUnitCost(row),
});

/** Use case: what the branch bought, by product, supplier and period (FR-PUR-6), from posted receipts. */
export async function listPurchaseHistory(
  db: Queryable,
  branchId: string,
  query: PurchaseHistoryQuery,
): Promise<PurchaseHistoryResponse> {
  const { rows, total, paidTotal } = await findPurchaseLines(db, branchId, query);
  return { lines: rows.map(historyLine), total, paidTotal };
}

/**
 * Use case: a product's last cost at the branch and its trend over the last receipts that were paid for, each with
 * its change from the one before. Lowest and highest are over the same receipts.
 */
export async function getProductPurchaseCosts(
  db: Queryable,
  branchId: string,
  productId: string,
): Promise<ProductPurchaseCosts> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { productId });
  // One more than shown, so the oldest point shown has a change too.
  const rows = await findPaidPurchases(db, branchId, productId, COST_TREND_LENGTH + 1);
  const costs = rows.map((row) => Money.of(paidBaseUnitCost(row)));
  const trend: CostPoint[] = rows.slice(0, COST_TREND_LENGTH).map((row, i) => ({
    receiptId: row.receiptId,
    receiptNumber: row.receiptNumber,
    postedDate: row.postedDate,
    supplier: { id: row.supplier.id, name: row.supplier.name },
    baseUnitCost: (costs[i] as Money).toFixed(4),
    changePercent: costChangePercent(costs[i + 1] ?? null, costs[i] as Money),
  }));
  const shown = costs.slice(0, COST_TREND_LENGTH);
  const pick = (better: (a: Money, b: Money) => boolean) =>
    shown.length === 0 ? null : shown.reduce((a, b) => (better(b, a) ? b : a)).toFixed(4);
  return {
    productId,
    lastCost: trend[0] ?? null,
    lowest: pick((a, b) => a.lessThan(b)),
    highest: pick((a, b) => a.greaterThan(b)),
    trend,
  };
}
