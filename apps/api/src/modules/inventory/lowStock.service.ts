import { businessDate } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { raiseAlert } from '../alerts/index.js';
import { findActiveBranches, type BranchRow } from '../organization/index.js';
import { insertLowStockCheck, lockLowStockCheck } from './lowStock.repository.js';
import { findStockPositions } from './positions.repository.js';
import { usableQuantity } from './stock.policy.js';
import { findReorderLevels } from './stockLevels.repository.js';

export interface ReorderCandidate {
  productId: string;
  /** Usable base units (`isUsable`): not in Quarantine, not blocked or recalled, not expired. */
  onHand: number;
  reorderLevel: number;
  reorderQty: number | null;
}

/**
 * Use case: the branch's products whose usable stock is at or below their reorder level (FR-INV-6). Reorder
 * suggestions and low-stock alerts both ask here, so they always agree with each other and with the ledger.
 */
export async function findLowStock(db: Queryable, branchId: string, today: string): Promise<ReorderCandidate[]> {
  const levels = await findReorderLevels(db, branchId);
  const positions = await findStockPositions(
    db,
    branchId,
    levels.map((level) => level.productId),
  );
  return levels
    .map((level) => ({ ...level, onHand: usableQuantity(positions.get(level.productId) ?? [], today) }))
    .filter((candidate) => candidate.onHand <= candidate.reorderLevel);
}

export interface LowStockCheckResult {
  branchId: string;
  businessDate: string;
  /** Products low today. */
  products: number;
  /** Of those, the ones that were not low at the last check: an alert names these. */
  newlyLow: number;
}

/**
 * The daily low-stock check at one branch, once per business date: it records which products are low and raises a
 * `low_stock` alert when some fell there since the last check, so the same products do not alert every day. Null
 * when it already ran today.
 */
export async function runLowStockCheck(
  db: Queryable,
  branch: BranchRow,
  now: Date,
): Promise<LowStockCheckResult | null> {
  return withTransaction(db, async (tx) => {
    const today = businessDate(now, branch.timeZone);
    const { ranToday, lastLow } = await lockLowStockCheck(tx, branch.id, today);
    if (ranToday) return null;
    const low = (await findLowStock(tx, branch.id, today)).map((candidate) => candidate.productId);
    const before = new Set(lastLow);
    const newlyLow = low.filter((productId) => !before.has(productId)).length;
    await insertLowStockCheck(tx, { branchId: branch.id, businessDate: today, productIds: low });
    if (newlyLow > 0) {
      await raiseAlert(tx, {
        branchId: branch.id,
        severity: 'warning',
        businessDate: today,
        data: { kind: 'low_stock', products: low.length, newlyLow },
      });
    }
    return { branchId: branch.id, businessDate: today, products: low.length, newlyLow };
  });
}

/** The daily low-stock job: every open branch, each in its own transaction. */
export async function checkLowStock(db: Queryable, now = new Date()): Promise<LowStockCheckResult[]> {
  const results: LowStockCheckResult[] = [];
  const errors: unknown[] = [];
  for (const branch of await findActiveBranches(db)) {
    try {
      const result = await runLowStockCheck(db, branch, now);
      if (result) results.push(result);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, `The low-stock check failed at ${errors.length} branch(es)`);
  return results;
}
