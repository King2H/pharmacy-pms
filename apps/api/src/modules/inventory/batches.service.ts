import {
  businessDate,
  type Batch,
  type BatchListResponse,
  type BatchQuery,
  type BatchStatusChangeRequest,
  type CreateRecallRequest,
  type Recall,
  type RecallListResponse,
  type RecallQuery,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { productExists } from '../catalogue/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations } from '../organization/index.js';
import {
  findBatch,
  findBatches,
  findBatchHistory,
  findBatchLots,
  findBatchMovements,
  findBatchStock,
  findProductBatches,
  findRecall,
  findRecallBatches,
  findRecallMoves,
  findRecalls,
  findStockOutsideQuarantine,
  insertBatchEvents,
  insertRecall,
  setBatchStatus,
  type BatchRow,
} from './batches.repository.js';
import { documentRefs, type DocumentRefLookups } from './documentRefs.js';
import { newIds } from './ledger.repository.js';
import { postMovements } from './ledger.service.js';

async function batchOrFail(db: Queryable, batchId: string, lock = false): Promise<BatchRow> {
  const batch = await findBatch(db, batchId, lock);
  if (!batch) throw new NotFoundError('No such batch', { id: batchId });
  return batch;
}

/** Use case: the batches, with what the signed-in branch holds of each. */
export async function listBatches(db: Queryable, branchId: string, query: BatchQuery): Promise<BatchListResponse> {
  return findBatches(db, branchId, query);
}

/**
 * Use case: one batch and its trace (FR-BAT-5): its status and history, where it came from (its lots and the
 * documents that brought them in) and where it went (every movement at the branch, with its document).
 */
export async function getBatch(
  db: Queryable,
  lookups: DocumentRefLookups,
  branchId: string,
  batchId: string,
): Promise<Batch> {
  const batch = await batchOrFail(db, batchId);
  const [history, lots, stock, movements] = await Promise.all([
    findBatchHistory(db, batchId),
    findBatchLots(db, branchId, batchId),
    findBatchStock(db, branchId, batchId),
    findBatchMovements(db, branchId, batchId),
  ]);
  const ref = await documentRefs(db, lookups, [...lots, ...movements]);
  return {
    ...batch,
    onHand: stock.reduce((total, line) => total + line.quantity, 0),
    history,
    lots: lots.map(({ docType, docId, ...lot }) => ({ ...lot, document: ref({ docType, docId }) })),
    stock,
    movements: movements.map(({ docType, docId, ...movement }) => ({
      ...movement,
      document: ref({ docType, docId }),
    })),
  };
}

/**
 * Use case: block an ok batch, or unblock a blocked one, with a reason and reference. A block holds the batch where
 * it is: nothing of it can be sold or moved out of Quarantine until it is unblocked. A recall is never undone.
 */
export async function changeBatchStatus(
  db: Queryable,
  lookups: DocumentRefLookups,
  actor: AuditActor,
  branchId: string,
  batchId: string,
  action: 'block' | 'unblock',
  input: BatchStatusChangeRequest,
): Promise<Batch> {
  await withTransaction(db, async (tx) => {
    const batch = await batchOrFail(tx, batchId, true);
    const [from, to] = action === 'block' ? (['ok', 'blocked'] as const) : (['blocked', 'ok'] as const);
    if (batch.status !== from) {
      throw new AppError('BATCH_STATUS', `A ${batch.status} batch cannot be ${action}ed`, {
        status: batch.status,
        action,
      });
    }
    await setBatchStatus(tx, [batchId], to);
    await insertBatchEvents(tx, [
      {
        batchId,
        branchId,
        action,
        reason: input.reason,
        reference: input.reference,
        recallId: null,
        userId: actor.userId,
      },
    ]);
    await recordAuditEvent(tx, {
      actor,
      action: action === 'block' ? 'batch.blocked' : 'batch.unblocked',
      entityId: batchId,
      data: {
        productId: batch.product.id,
        batchNo: batch.batchNo,
        expiryDate: batch.expiryDate,
        reason: input.reason,
        reference: input.reference,
      },
    });
  });
  return getBatch(db, lookups, branchId, batchId);
}

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/**
 * Use case: a recall (Phase 1 §5.5), in one transaction: every batch of the product with these numbers is recalled
 * at once (any expiry), and the branch's stock of them anywhere but Quarantine moves to its default Quarantine
 * (RCL movements at the lots' cost). From there it leaves only by a return to the supplier or a disposal.
 */
export async function createRecall(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: CreateRecallRequest,
  now = new Date(),
): Promise<Recall> {
  const id = await withTransaction(db, async (tx) => {
    if (!(await productExists(tx, input.productId))) throw fieldError('No such product', ['productId']);
    const batches = await findProductBatches(tx, input.productId, input.batchNos);
    input.batchNos.forEach((batchNo, index) => {
      if (!batches.some((batch) => batch.batchNo === batchNo)) {
        throw fieldError('No batch of this product has this number', ['batchNos', index]);
      }
    });
    const branch = await findBranch(tx, branchId);
    if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
    const quarantine = (await findBranchLocations(tx, branchId)).find((l) => l.kind === 'quarantine' && l.isDefault);
    if (!quarantine) throw new Error(`Branch ${branchId} has no default Quarantine location`);
    const date = businessDate(now, branch.timeZone);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'RCL', businessDate: date });
    const batchIds = batches.map((batch) => batch.id);
    const recallId = await insertRecall(tx, { ...input, number, branchId, userId: actor.userId, batchIds });
    await setBatchStatus(
      tx,
      batches.filter((batch) => batch.status !== 'recalled').map((batch) => batch.id),
      'recalled',
    );
    await insertBatchEvents(
      tx,
      batchIds.map((batchId) => ({
        batchId,
        branchId,
        action: 'recall' as const,
        reason: input.reason,
        reference: null,
        recallId,
        userId: actor.userId,
      })),
    );

    const stock = await findStockOutsideQuarantine(tx, branchId, batchIds);
    // One line id per move pairs its way out with its way in.
    const lineIds = await newIds(tx, stock.length);
    const movement = (line: (typeof stock)[number], index: number) => ({
      branchId,
      lotId: line.lotId,
      unitCost: line.unitCost,
      docType: 'RCL',
      docId: recallId,
      docLineId: lineIds[index] as string,
      businessDate: date,
    });
    await postMovements(
      tx,
      stock.flatMap((line, index) => [
        {
          ...movement(line, index),
          locationId: line.locationId,
          qtyDelta: -line.quantity,
          movementType: 'transfer_out' as const,
        },
        {
          ...movement(line, index),
          locationId: quarantine.id,
          qtyDelta: line.quantity,
          movementType: 'transfer_in' as const,
        },
      ]),
      actor.userId,
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'batch.recalled',
      entityId: recallId,
      data: {
        number,
        productId: input.productId,
        batches: batches.map((batch) => ({ id: batch.id, batchNo: batch.batchNo, from: batch.status })),
        reference: input.reference,
        reason: input.reason,
        quarantinedBaseUnits: stock.reduce((total, line) => total + line.quantity, 0),
      },
    });
    return recallId;
  });
  return getRecall(db, id);
}

/** Use case: one recall, with its batches and what it moved to Quarantine. */
export async function getRecall(db: Queryable, recallId: string): Promise<Recall> {
  const recall = await findRecall(db, recallId);
  if (!recall) throw new NotFoundError('No such recall', { id: recallId });
  const [batches, moved] = await Promise.all([findRecallBatches(db, recallId), findRecallMoves(db, recallId)]);
  return { ...recall, batches, moved };
}

/** Use case: the recalls, newest first. */
export async function listRecalls(db: Queryable, query: RecallQuery): Promise<RecallListResponse> {
  return findRecalls(db, query);
}
