import {
  businessDate,
  Money,
  type CreateSupplierReturnRequest,
  type QuarantineLot,
  type SupplierReturn,
  type SupplierReturnListResponse,
  type SupplierReturnQuery,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { checkQuarantineLines, quarantineStock, quarantineValue, takeFromQuarantine } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, type BranchRow } from '../organization/index.js';
import { creditSupplierReturn, findReturnCreditNotes } from '../payables/index.js';
import { findSupplier } from '../suppliers/index.js';
import { findReceiptRefs } from './goodsReceipts.repository.js';
import {
  findLotReceipts,
  findSupplierReturnHeader,
  findSupplierReturnLines,
  findSupplierReturns,
  insertSupplierReturn,
  insertSupplierReturnLines,
  newIds,
} from './supplierReturns.repository.js';

/** Who returns stock, and whether they see costs (costs.view). */
export interface SupplierReturnActor extends AuditActor {
  userId: string;
  canSeeCosts: boolean;
}

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/** Credited: the return's credit notes that are not voided. */
const creditedBy = (notes: readonly { amount: string; status: string }[]) =>
  Money.sum(notes.filter((note) => note.status === 'posted').map((note) => Money.of(note.amount))).toFixed(2);

/**
 * Use case: what in the branch's Quarantine may go back to this supplier: lots received from them, and opening or
 * found stock, which came on no receipt. Lots received from another supplier are left out.
 */
export async function returnableStock(
  db: Queryable,
  branchId: string,
  supplierId: string,
  withCost: boolean,
): Promise<QuarantineLot[]> {
  const lots = await quarantineStock(db, { GRN: findReceiptRefs }, branchId, { withCost });
  const receipts = await findLotReceipts(
    db,
    lots.map((lot) => lot.lotId),
  );
  return lots.filter((lot) => (receipts.get(lot.lotId)?.supplierId ?? supplierId) === supplierId);
}

/** Use case: one return of the signed-in branch; money only for those who may see costs. */
export async function getSupplierReturn(
  db: Queryable,
  branchId: string,
  id: string,
  canSeeCosts: boolean,
): Promise<SupplierReturn> {
  const header = await findSupplierReturnHeader(db, branchId, id);
  if (!header) throw new NotFoundError('No such return to a supplier', { id });
  const [lines, notes] = await Promise.all([findSupplierReturnLines(db, id), findReturnCreditNotes(db, [id])]);
  const creditNotes = notes.get(id) ?? [];
  return {
    ...header,
    value: canSeeCosts ? header.value : null,
    creditDue: canSeeCosts ? header.creditDue : null,
    credited: canSeeCosts ? creditedBy(creditNotes) : null,
    creditNotes: canSeeCosts ? creditNotes : [],
    lines: lines.map((line) => ({
      ...line,
      unitCost: canSeeCosts ? line.unitCost : null,
      value: canSeeCosts ? line.value : null,
    })),
  };
}

/** Use case: the branch's returns to suppliers, newest first. */
export async function listSupplierReturns(
  db: Queryable,
  branchId: string,
  query: SupplierReturnQuery,
  canSeeCosts: boolean,
): Promise<SupplierReturnListResponse> {
  const { returns, total } = await findSupplierReturns(db, branchId, query);
  const notes = canSeeCosts
    ? await findReturnCreditNotes(
        db,
        returns.map((row) => row.id),
      )
    : new Map();
  return {
    returns: returns.map((row) => ({
      ...row,
      value: canSeeCosts ? row.value : null,
      creditDue: canSeeCosts ? row.creditDue : null,
      credited: canSeeCosts ? creditedBy(notes.get(row.id) ?? []) : null,
    })),
    total,
  };
}

/**
 * Use case: return stock in Quarantine to its supplier (FR-PUR-5), posted at once. In one transaction: the lines
 * are checked against the branch's Quarantine as it is now and against where each lot came from (a lot received
 * from another supplier does not go back to this one), the return is numbered (SUR), payables works out what the
 * supplier owes for the goods and, when credit is asked for, raises a credit note on each invoice they were bought
 * on, and each line takes its stock out with a `supplier_return` movement.
 */
export async function createSupplierReturn(
  db: Queryable,
  actor: SupplierReturnActor,
  branchId: string,
  input: CreateSupplierReturnRequest,
  now = new Date(),
): Promise<SupplierReturn> {
  const branch = await branchOf(db, branchId);
  const today = businessDate(now, branch.timeZone);
  if (!(await findSupplier(db, input.supplierId))) throw fieldError('No such supplier', ['supplierId']);
  const id = await withTransaction(db, async (tx) => {
    const lines = await checkQuarantineLines(tx, branchId, input.lines);
    const receipts = await findLotReceipts(
      tx,
      lines.map((line) => line.lotId),
    );
    lines.forEach((line, index) => {
      const receipt = receipts.get(line.lotId);
      if (receipt && receipt.supplierId !== input.supplierId) {
        throw fieldError(`Received from ${receipt.supplierName} (${receipt.number}): it goes back to them`, [
          'lines',
          index,
          'lotId',
        ]);
      }
    });
    const value = quarantineValue(lines);
    const ids = await newIds(tx, lines.length + 1);
    const [returnId, ...lineIds] = ids as [string, ...string[]];
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'SUR', businessDate: today });
    const credit = await creditSupplierReturn(tx, actor, {
      id: returnId,
      number,
      branchId,
      supplierId: input.supplierId,
      businessDate: today,
      supplierReference: input.supplierReference,
      requestCredit: input.requestCredit,
      goods: lines.flatMap((line) => {
        const receipt = receipts.get(line.lotId);
        return receipt ? [{ goodsReceiptId: receipt.goodsReceiptId, cost: quarantineValue([line]).toString() }] : [];
      }),
    });
    const noReceipt = quarantineValue(lines.filter((line) => !receipts.has(line.lotId))).round();
    const creditDue = credit.due.plus(noReceipt);
    await insertSupplierReturn(tx, {
      id: returnId,
      number,
      branchId,
      supplierId: input.supplierId,
      businessDate: today,
      reason: input.reason,
      note: input.note,
      supplierReference: input.supplierReference,
      requestCredit: input.requestCredit,
      value: value.toString(),
      creditDue: creditDue.toFixed(2),
      userId: actor.userId,
    });
    const rows = lines.map((line, index) => ({
      ...line,
      id: lineIds[index] as string,
      docLineId: lineIds[index] as string,
      goodsReceiptId: receipts.get(line.lotId)?.goodsReceiptId ?? null,
    }));
    await insertSupplierReturnLines(tx, returnId, rows);
    await takeFromQuarantine(tx, {
      branchId,
      businessDate: today,
      docType: 'SUR',
      docId: returnId,
      movementType: 'supplier_return',
      userId: actor.userId,
      lines: rows,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_return.posted',
      entityId: returnId,
      data: {
        number,
        supplierId: input.supplierId,
        reason: input.reason,
        lines: rows.length,
        baseUnits: rows.reduce((total, row) => total + row.quantity, 0),
        value: value.toString(),
        creditDue: creditDue.toFixed(2),
        credited: credit.credited.toFixed(2),
      },
    });
    return returnId;
  });
  return getSupplierReturn(db, branchId, id, actor.canSeeCosts);
}
