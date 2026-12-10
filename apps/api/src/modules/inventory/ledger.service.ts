import type { Expiry, StockLot, StockOnHand } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { productExists } from '../catalogue/index.js';
import {
  batchKey,
  findLedgerDifferences,
  findLotBalances,
  insertLots,
  insertMovements,
  newIds,
  upsertBatches,
  type LedgerDifference,
  type NewMovement,
} from './ledger.repository.js';
import { isSellable } from './stock.policy.js';

/**
 * The stock ledger's posting port (ADR-0004). Documents that move stock (opening stock, goods receipts, sales,
 * transfers, adjustments…) post through these functions, inside the transaction that posts the document; nothing
 * else writes the ledger.
 */

export type MovementType = NewMovement['movementType'];

export interface ReceiptLine {
  productId: string;
  batchNo: string;
  expiry: Expiry;
  mfgDate: string | null;
  locationId: string;
  /** Whole base units, above zero. */
  baseQuantity: number;
  /** Cost of one base unit, up to 4 decimal places. */
  unitCost: string;
  docLineId?: string | null;
}

export interface Receipt {
  branchId: string;
  businessDate: string;
  docType: string;
  docId: string;
  source: StockLot['source'];
  movementType: MovementType;
  userId: string | null;
  lines: readonly ReceiptLine[];
}

/**
 * Stock coming in: each line becomes a new lot (one arrival of a batch at one cost) and a movement into its
 * location. Batches are found or created by product, number and expiry. Returns the lots' ids, line by line.
 */
export async function receiveStock(tx: Queryable, receipt: Receipt): Promise<string[]> {
  const batchIds = await upsertBatches(
    tx,
    receipt.lines.map((line) => ({
      productId: line.productId,
      batchNo: line.batchNo,
      expiryDate: line.expiry.date,
      expiryPrecision: line.expiry.precision,
      mfgDate: line.mfgDate,
    })),
    receipt.userId,
  );
  const lotIds = await newIds(tx, receipt.lines.length);
  const lots = receipt.lines.map((line, index) => ({
    id: lotIds[index] as string,
    batchId: batchIds.get(batchKey({ ...line, expiryDate: line.expiry.date })) as string,
    branchId: receipt.branchId,
    unitCost: line.unitCost,
    source: receipt.source,
    docType: receipt.docType,
    docId: receipt.docId,
  }));
  await insertLots(tx, lots, receipt.userId);
  await postMovements(
    tx,
    receipt.lines.map((line, index) => ({
      branchId: receipt.branchId,
      lotId: lots[index]!.id,
      locationId: line.locationId,
      qtyDelta: line.baseQuantity,
      movementType: receipt.movementType,
      unitCost: line.unitCost,
      docType: receipt.docType,
      docId: receipt.docId,
      docLineId: line.docLineId ?? null,
      businessDate: receipt.businessDate,
    })),
    receipt.userId,
  );
  return lotIds;
}

const isNegativeStock = (error: unknown) => {
  const { code, constraint } = error as { code?: string; constraint?: string };
  return code === '23514' && constraint === 'stock_balance_not_negative';
};

/**
 * Appends movements to the ledger. A movement that would take a lot at a location below zero fails, and with it
 * the whole document: INSUFFICIENT_STOCK.
 */
export async function postMovements(
  tx: Queryable,
  movements: readonly NewMovement[],
  userId: string | null,
): Promise<void> {
  try {
    await insertMovements(tx, movements, userId);
  } catch (error) {
    if (isNegativeStock(error)) throw new AppError('INSUFFICIENT_STOCK', 'Not enough stock for this movement');
    throw error;
  }
}

/**
 * Use case: what a branch holds of a product (FR-INV-1), lot by lot, first to expire first. The cost of each lot
 * only for those who may see costs.
 */
export async function stockOnHand(
  db: Queryable,
  input: { branchId: string; productId: string; withCost: boolean; today: string },
): Promise<StockOnHand> {
  if (!(await productExists(db, input.productId))) {
    throw new NotFoundError('No such product', { productId: input.productId });
  }
  const lots = await findLotBalances(db, input.branchId, input.productId);
  return {
    productId: input.productId,
    onHand: lots.reduce((total, lot) => total + lot.quantity, 0),
    sellable: lots.filter((lot) => isSellable(lot, input.today)).reduce((total, lot) => total + lot.quantity, 0),
    lots: lots.map((lot) => ({ ...lot, unitCost: input.withCost ? lot.unitCost : null })),
  };
}

/**
 * Use case: the ledger check (`npm run db:check`, and after the API tests). Every balance must be the sum of its
 * movements; the list of the ones that are not is empty when the ledger is sound.
 */
export async function reconcileLedger(db: Queryable): Promise<LedgerDifference[]> {
  return findLedgerDifferences(db);
}
