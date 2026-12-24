import type { BatchCorrection, CreateBatchCorrectionRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, postingDate } from '../organization/index.js';
import {
  findBatchCorrection,
  findCorrectableLot,
  findLotStock,
  insertBatchCorrection,
} from './batchCorrections.repository.js';
import { lockProductStock } from './fefo.repository.js';
import { batchKey, insertLots, newIds, upsertBatches } from './ledger.repository.js';
import { postMovements } from './ledger.service.js';

/** The lots a correction can take: those whose batch and expiry were typed in (owner's decision of 2026-12-24). */
const CORRECTABLE_SOURCES = new Set(['receipt', 'opening']);

const notCorrectable = (reason: 'source' | 'recalled' | 'empty', message: string) =>
  new AppError('BATCH_NOT_CORRECTABLE', message, { reason });

const fieldError = (message: string, path: string) =>
  new ValidationError(message, { issues: [{ path: ['body', path], message, code: 'custom' }] });

/** Use case: one batch correction of the branch. */
export async function getBatchCorrection(db: Queryable, branchId: string, id: string): Promise<BatchCorrection> {
  const correction = await findBatchCorrection(db, branchId, id);
  if (!correction) throw new NotFoundError('No such batch correction', { id });
  return correction;
}

/**
 * Use case: correct a lot's mistyped batch number or expiry (#167, CA-19). What is left of the lot, at every location,
 * moves into a new lot of the corrected batch: same cost, same goods receipt or opening stock, received at the same
 * time, its origin the lot as first received. The movements (`batch_correction`, numbered BCR) change no value.
 * What was sold or moved under the mistyped batch stays as it was posted; the trace links the two.
 */
export async function correctBatch(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: CreateBatchCorrectionRequest,
  now = new Date(),
): Promise<BatchCorrection> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  const id = await withTransaction(db, async (tx) => {
    const lot = await findCorrectableLot(tx, branchId, input.lotId);
    if (!lot) throw new NotFoundError('No such lot at this branch', { lotId: input.lotId });
    if (!CORRECTABLE_SOURCES.has(lot.source)) {
      throw notCorrectable('source', 'Only a lot from a goods receipt or opening stock can be corrected');
    }
    if (lot.batch.status === 'recalled') {
      throw notCorrectable('recalled', 'This batch is recalled: deal with the recall before correcting it');
    }
    const { batch } = lot;
    if (input.batchNo === batch.batchNo && input.expiry.date === batch.expiryDate) {
      throw fieldError('This is the batch the lot already has', 'batchNo');
    }
    // Every sale of the product at the branch waits: what the lot holds cannot change between reading and moving it.
    await lockProductStock(tx, branchId, [batch.productId]);
    const stock = await findLotStock(tx, lot.id);
    const baseQuantity = stock.reduce((total, line) => total + line.quantity, 0);
    if (baseQuantity === 0) throw notCorrectable('empty', 'Nothing is left of this lot to correct');

    const target = {
      productId: batch.productId,
      batchNo: input.batchNo,
      expiryDate: input.expiry.date,
      expiryPrecision: input.expiry.precision,
      // The manufacturing date was not in question; it stays unless it would no longer come before the expiry.
      mfgDate: batch.mfgDate !== null && batch.mfgDate < input.expiry.date ? batch.mfgDate : null,
    };
    const batchIds = await upsertBatches(tx, [target], actor.userId);
    const [correctionId, toLotId] = (await newIds(tx, 2)) as [string, string];
    await insertLots(
      tx,
      [
        {
          id: toLotId,
          batchId: batchIds.get(batchKey(target)) as string,
          branchId,
          unitCost: lot.unitCost,
          source: lot.source,
          docType: lot.docType,
          docId: lot.docId,
          originLotId: lot.originLotId ?? lot.id,
          receivedAt: lot.receivedAt,
        },
      ],
      actor.userId,
    );
    const businessDate = await postingDate(tx, branch, now);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'BCR', businessDate });
    await insertBatchCorrection(tx, {
      id: correctionId,
      number,
      branchId,
      fromLotId: lot.id,
      toLotId,
      reason: input.reason,
      baseQuantity,
      businessDate,
      userId: actor.userId,
    });
    const movement = { branchId, movementType: 'batch_correction', unitCost: lot.unitCost, docType: 'BCR' };
    await postMovements(
      tx,
      stock.flatMap(({ locationId, quantity }) => [
        {
          ...movement,
          lotId: lot.id,
          locationId,
          qtyDelta: -quantity,
          docId: correctionId,
          docLineId: null,
          businessDate,
        },
        {
          ...movement,
          lotId: toLotId,
          locationId,
          qtyDelta: quantity,
          docId: correctionId,
          docLineId: null,
          businessDate,
        },
      ]),
      actor.userId,
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'batch.corrected',
      entityId: correctionId,
      data: {
        number,
        productId: batch.productId,
        fromLotId: lot.id,
        toLotId,
        from: { batchNo: batch.batchNo, expiryDate: batch.expiryDate, expiryPrecision: batch.expiryPrecision },
        to: { batchNo: target.batchNo, expiryDate: target.expiryDate, expiryPrecision: target.expiryPrecision },
        document: { type: lot.docType, id: lot.docId },
        baseQuantity,
        reason: input.reason,
      },
    });
    return correctionId;
  });
  return getBatchCorrection(db, branchId, id);
}
