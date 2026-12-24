import type { BatchSales, SaleTrace } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordRead, type AuditActor } from '../audit/index.js';
import {
  findBatchSales,
  findLinkedBatches,
  findSaleLineLots,
  findTracedBatch,
  findTracedSale,
} from './trace.repository.js';

/** Who traces: their branch, and whether they may see who the patients are (patients.view). */
export interface TraceReader {
  branchId: string;
  seesPatients: boolean;
  actor: AuditActor;
}

/**
 * Use case: forward trace of a batch (#140, FR-BAT-5): every sale at the branch that took it, what came back, and
 * who it went to, so a recall can reach them. A batch linked by a correction (#167) is the same stock: its sales count.
 * Patients are named only for a reader with patients.view, and such a
 * read is audited (#117).
 */
export async function batchSales(db: Queryable, reader: TraceReader, batchId: string): Promise<BatchSales> {
  const batch = await findTracedBatch(db, batchId);
  if (!batch) throw new NotFoundError('No such batch', { id: batchId });
  const [linkedBatches, sales] = await Promise.all([
    findLinkedBatches(db, reader.branchId, batchId),
    findBatchSales(db, reader.branchId, batchId, reader.seesPatients),
  ]);
  if (reader.seesPatients && sales.some((sale) => sale.patient)) {
    await recordRead(db, { actor: reader.actor, action: 'batch.patients_viewed', entityId: batchId });
  }
  const given = sales.reduce((total, sale) => total + sale.given, 0);
  const returned = sales.reduce((total, sale) => total + sale.returned, 0);
  return {
    batch,
    linkedBatches,
    sales,
    totals: { given, returned, net: given - returned },
    patientsShown: reader.seesPatients,
  };
}

/**
 * Use case: backward trace of a sale (#140): the batches each line took, how each lot came in, and the goods
 * receipts and suppliers of those batches at the branch.
 */
export async function saleTrace(db: Queryable, branchId: string, saleId: string): Promise<SaleTrace> {
  const sale = await findTracedSale(db, branchId, saleId);
  if (!sale) throw new NotFoundError('No such sale', { id: saleId });
  return { sale, lines: await findSaleLineLots(db, branchId, saleId) };
}
