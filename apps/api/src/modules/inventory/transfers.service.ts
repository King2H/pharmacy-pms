import {
  businessDate,
  type CancelStockTransferRequest,
  type LocationKind,
  type SaveStockTransferRequest,
  type StockTransfer,
  type StockTransferListResponse,
  type StockTransferQuery,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { unitsByIds } from '../catalogue/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, type BranchRow, postingDate } from '../organization/index.js';
import { postMovements } from './ledger.service.js';
import { assertCanTransfer, releasesFromQuarantine, transferLineProblem } from './transfer.policy.js';
import {
  findLotsAt,
  findTransferHeader,
  findTransferLines,
  findTransfers,
  insertTransfer,
  markTransferCancelled,
  markTransferPosted,
  replaceTransferLines,
  updateTransfer,
  type NewTransferLine,
  type TransferHeader,
} from './transfers.repository.js';

/** Who is moving the stock, and whether they may release it from quarantine (batches.block). */
export interface TransferActor extends AuditActor {
  canReleaseQuarantine: boolean;
}

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

function assertMayRelease(actor: TransferActor, from: LocationKind, to: LocationKind): void {
  if (releasesFromQuarantine(from, to) && !actor.canReleaseQuarantine) {
    throw new AppError('FORBIDDEN', 'Releasing stock from quarantine needs the batches.block permission', {
      permission: 'batches.block',
    });
  }
}

/**
 * Checks a draft against the branch as it is now: both locations active and the branch's, every lot at the branch
 * with enough at the source, units of the lot's product, nothing unsellable to a sellable location. Returns the
 * lines with their base quantities.
 */
async function checkDraft(
  db: Queryable,
  actor: TransferActor,
  branch: BranchRow,
  input: SaveStockTransferRequest,
  today: string,
): Promise<NewTransferLine[]> {
  const locations = new Map((await findBranchLocations(db, branch.id)).filter((l) => l.isActive).map((l) => [l.id, l]));
  const from = locations.get(input.fromLocationId);
  if (!from) throw fieldError('Not an active location of this branch', ['fromLocationId']);
  const to = locations.get(input.toLocationId);
  if (!to) throw fieldError('Not an active location of this branch', ['toLocationId']);
  assertMayRelease(actor, from.kind, to.kind);
  const [lots, units] = await Promise.all([
    findLotsAt(
      db,
      branch.id,
      from.id,
      input.lines.map((line) => line.lotId),
    ),
    unitsByIds(
      db,
      input.lines.map((line) => line.productUnitId),
    ),
  ]);
  const unitById = new Map(units.map((unit) => [unit.unitId, unit]));
  return input.lines.map((line, index) => {
    const unit = unitById.get(line.productUnitId);
    const problem = transferLineProblem({ lot: lots.get(line.lotId), unit, quantity: line.quantity }, to.kind, today);
    if (problem) throw fieldError(problem.message, ['lines', index, problem.field]);
    return { ...line, baseQuantity: line.quantity * (unit as { factor: number }).factor };
  });
}

async function transferOrFail(db: Queryable, branchId: string, id: string, lock = false): Promise<TransferHeader> {
  const transfer = await findTransferHeader(db, branchId, id, lock);
  if (!transfer) throw new NotFoundError('No such stock transfer', { id });
  return transfer;
}

/** Use case: one transfer of the signed-in branch, with what each lot holds at the source now. */
export async function getStockTransfer(db: Queryable, branchId: string, transferId: string): Promise<StockTransfer> {
  const header = await transferOrFail(db, branchId, transferId);
  const lines = await findTransferLines(db, transferId, header.from.id);
  return {
    ...header,
    lines: lines.map(({ id: _id, unitCost: _cost, ...line }) => line),
  };
}

/** Use case: the branch's transfers, newest first. */
export async function listStockTransfers(
  db: Queryable,
  branchId: string,
  query: StockTransferQuery,
): Promise<StockTransferListResponse> {
  return findTransfers(db, branchId, query);
}

/** Use case: start a draft. It takes its number now, from the branch's TRF series; no stock moves yet. */
export async function createStockTransfer(
  db: Queryable,
  actor: TransferActor,
  branchId: string,
  input: SaveStockTransferRequest,
  now = new Date(),
): Promise<StockTransfer> {
  const id = await withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    const date = businessDate(now, branch.timeZone);
    const lines = await checkDraft(tx, actor, branch, input, date);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'TRF', businessDate: date });
    const transferId = await insertTransfer(tx, { ...input, number, branchId, userId: actor.userId });
    await replaceTransferLines(tx, transferId, lines);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_transfer.created',
      entityId: transferId,
      data: { number, from: input.fromLocationId, to: input.toLocationId, lines: lines.length },
    });
    return transferId;
  });
  return getStockTransfer(db, branchId, id);
}

/** Use case: change a draft: its locations, notes and all its lines. */
export async function updateStockTransfer(
  db: Queryable,
  actor: TransferActor,
  branchId: string,
  transferId: string,
  input: SaveStockTransferRequest,
  now = new Date(),
): Promise<StockTransfer> {
  await withTransaction(db, async (tx) => {
    const transfer = await transferOrFail(tx, branchId, transferId, true);
    assertCanTransfer('edit', transfer.status);
    const branch = await branchOf(tx, branchId);
    const lines = await checkDraft(tx, actor, branch, input, businessDate(now, branch.timeZone));
    await updateTransfer(tx, transferId, input);
    await replaceTransferLines(tx, transferId, lines);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_transfer.updated',
      entityId: transferId,
      data: { number: transfer.number, from: input.fromLocationId, to: input.toLocationId, lines: lines.length },
    });
  });
  return getStockTransfer(db, branchId, transferId);
}

/**
 * Use case: post a draft, in one transaction: each line leaves the source (transfer_out) and arrives at the
 * destination (transfer_in), the same lot at its own cost, so the branch's stock value does not change. The draft
 * is checked again first, since stock, batches and dates may have changed since it was saved.
 */
export async function postStockTransfer(
  db: Queryable,
  actor: TransferActor,
  branchId: string,
  transferId: string,
  now = new Date(),
): Promise<StockTransfer> {
  await withTransaction(db, async (tx) => {
    const transfer = await transferOrFail(tx, branchId, transferId, true);
    assertCanTransfer('post', transfer.status);
    const branch = await branchOf(tx, branchId);
    const date = await postingDate(tx, branch, now);
    const lines = await findTransferLines(tx, transferId, transfer.from.id);
    if (lines.length === 0) {
      throw new AppError('STOCK_TRANSFER_NOT_VALID', 'A transfer needs at least one line', { issues: [] });
    }
    try {
      await checkDraft(
        tx,
        actor,
        branch,
        {
          fromLocationId: transfer.from.id,
          toLocationId: transfer.to.id,
          notes: transfer.notes,
          lines: lines.map((line) => ({
            lotId: line.lot.id,
            productUnitId: line.unit.id,
            quantity: line.quantity,
          })),
        },
        date,
      );
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      throw new AppError('STOCK_TRANSFER_NOT_VALID', 'The transfer is no longer valid, so nothing was posted', {
        issues: error.details.issues,
      });
    }
    const movement = (line: (typeof lines)[number]) => ({
      branchId,
      lotId: line.lot.id,
      unitCost: line.unitCost,
      docType: 'TRF',
      docId: transferId,
      docLineId: line.id,
      businessDate: date,
    });
    await postMovements(
      tx,
      lines.flatMap((line) => [
        {
          ...movement(line),
          locationId: transfer.from.id,
          qtyDelta: -line.baseQuantity,
          movementType: 'transfer_out' as const,
        },
        {
          ...movement(line),
          locationId: transfer.to.id,
          qtyDelta: line.baseQuantity,
          movementType: 'transfer_in' as const,
        },
      ]),
      actor.userId,
    );
    await markTransferPosted(tx, transferId, { businessDate: date, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_transfer.posted',
      entityId: transferId,
      data: {
        number: transfer.number,
        from: transfer.from.id,
        to: transfer.to.id,
        lines: lines.length,
        baseUnits: lines.reduce((total, line) => total + line.baseQuantity, 0),
      },
    });
  });
  return getStockTransfer(db, branchId, transferId);
}

/** Use case: cancel a draft, with the reason. Nothing had moved, so nothing moves back. */
export async function cancelStockTransfer(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  transferId: string,
  input: CancelStockTransferRequest,
): Promise<StockTransfer> {
  await withTransaction(db, async (tx) => {
    const transfer = await transferOrFail(tx, branchId, transferId, true);
    assertCanTransfer('cancel', transfer.status);
    await markTransferCancelled(tx, transferId, input.reason);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_transfer.cancelled',
      entityId: transferId,
      data: { number: transfer.number, reason: input.reason },
    });
  });
  return getStockTransfer(db, branchId, transferId);
}
