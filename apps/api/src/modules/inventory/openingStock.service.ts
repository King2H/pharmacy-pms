import { businessDate, type OpeningStock, type OpeningStockReport, type OpeningStockRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { lookupUnits } from '../catalogue/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, type BranchRow, postingDate } from '../organization/index.js';
import { newIds, productsWithStock } from './ledger.repository.js';
import { receiveStock } from './ledger.service.js';
import { planOpeningStock, type OpeningStockPlan } from './openingStock.policy.js';
import { findOpeningStocks, insertOpeningStock, insertOpeningStockLines } from './openingStock.repository.js';

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

async function plan(
  db: Queryable,
  branch: BranchRow,
  input: OpeningStockRequest,
  now: Date,
): Promise<OpeningStockPlan> {
  const codes = new Set<string>();
  const barcodes = new Set<string>();
  for (const row of input.rows) {
    const code = row.product_code?.trim().toUpperCase();
    const barcode = row.barcode?.trim();
    if (code) codes.add(code);
    if (barcode) barcodes.add(barcode);
  }
  const units = await lookupUnits(db, { codes: [...codes], barcodes: [...barcodes] });
  const [locations, withStock] = await Promise.all([
    findBranchLocations(db, branch.id),
    productsWithStock(db, branch.id, [...new Set(units.units.map((unit) => unit.productId))]),
  ]);
  return planOpeningStock(input.rows, { units, locations, withStock, today: businessDate(now, branch.timeZone) });
}

/** Use case: the dry run. Every row is checked as posting would check it; nothing is written. */
export async function checkOpeningStock(
  db: Queryable,
  branchId: string,
  input: OpeningStockRequest,
  now = new Date(),
): Promise<OpeningStockReport> {
  return (await plan(db, await branchOf(db, branchId), input, now)).report;
}

/**
 * Use case: post opening stock at the signed-in branch (G31). The rows are checked again and posted in one
 * transaction only if no row has an error: an OPN document, a lot per row, and an `opening` movement into its
 * location. Warnings (stock already held, short expiry, repeated rows) do not stop it.
 */
export async function postOpeningStock(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: OpeningStockRequest,
  now = new Date(),
): Promise<OpeningStock> {
  return withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    const { report, lines } = await plan(tx, branch, input, now);
    if (report.rowsWithErrors > 0) {
      throw new AppError('IMPORT_NOT_VALID', 'Some rows have errors, so nothing was posted', { report });
    }
    const date = await postingDate(tx, branch, now);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'OPN', businessDate: date });
    const [id] = (await newIds(tx, 1)) as [string];
    const document = {
      id,
      number,
      branchId: branch.id,
      businessDate: date,
      fileName: input.fileName || null,
      notes: input.notes || null,
      userId: actor.userId,
    };
    await insertOpeningStock(tx, document);
    const lotIds = await receiveStock(tx, {
      branchId: branch.id,
      businessDate: date,
      docType: 'OPN',
      docId: id,
      source: 'opening',
      movementType: 'opening',
      userId: actor.userId,
      lines: lines.map((line) => ({ ...line, unitCost: line.baseUnitCost })),
    });
    await insertOpeningStockLines(
      tx,
      id,
      lines.map((line, index) => ({
        lineNo: index + 1,
        productUnitId: line.unitId,
        quantity: line.quantity,
        unitCost: line.unitCost,
        lotId: lotIds[index] as string,
        locationId: line.locationId,
      })),
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'opening_stock.posted',
      entityId: id,
      data: {
        number,
        fileName: document.fileName,
        lines: lines.length,
        baseUnits: lines.reduce((total, line) => total + line.baseQuantity, 0),
        warnings: report.rowsWithWarnings,
      },
    });
    const [posted] = (await findOpeningStocks(tx, branch.id)).filter((doc) => doc.id === id);
    return posted as OpeningStock;
  });
}

/** Use case: the branch's opening stock documents. */
export async function listOpeningStocks(db: Queryable, branchId: string): Promise<OpeningStock[]> {
  return findOpeningStocks(db, branchId);
}
