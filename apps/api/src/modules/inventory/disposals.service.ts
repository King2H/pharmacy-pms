import {
  businessDate,
  type CreateDisposalRequest,
  type Disposal,
  type DisposalListResponse,
  type DisposalQuery,
  Money,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, type BranchRow, postingDate } from '../organization/index.js';
import {
  findDisposalHeader,
  findDisposalLines,
  findDisposals,
  insertDisposal,
  insertDisposalLines,
} from './disposals.repository.js';
import { newIds } from './ledger.repository.js';
import { checkQuarantineLines, quarantineValue, takeFromQuarantine } from './quarantine.service.js';

/** Who records a disposal, and whether they see costs (costs.view). */
export interface DisposalActor extends AuditActor {
  userId: string;
  canSeeCosts: boolean;
}

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/** Use case: one disposal of the signed-in branch, costs only for those who may see them. */
export async function getDisposal(
  db: Queryable,
  branchId: string,
  disposalId: string,
  canSeeCosts: boolean,
): Promise<Disposal> {
  const header = await findDisposalHeader(db, branchId, disposalId);
  if (!header) throw new NotFoundError('No such disposal', { id: disposalId });
  const lines = await findDisposalLines(db, disposalId);
  return {
    ...header,
    value: canSeeCosts ? header.value : null,
    lines: lines.map((line) => ({
      ...line,
      unitCost: canSeeCosts ? line.unitCost : null,
      value: canSeeCosts ? line.value : null,
    })),
  };
}

/** Use case: the branch's disposals, newest first. */
export async function listDisposals(
  db: Queryable,
  branchId: string,
  query: DisposalQuery,
  canSeeCosts: boolean,
): Promise<DisposalListResponse> {
  const found = await findDisposals(db, branchId, query);
  return {
    disposals: found.disposals.map((disposal) => ({ ...disposal, value: canSeeCosts ? disposal.value : null })),
    total: found.total,
    totals: { quantity: found.quantity, value: canSeeCosts ? Money.of(found.value).toFixed(2) : null },
  };
}

/**
 * Use case: record a disposal (FR-BAT-6, R5), posted at once. In one transaction: the lines are checked against
 * the branch's Quarantine as it is now and valued at lot cost, the disposal is numbered (DSP) with its method,
 * witnesses and the authority's reference, and each line takes its stock out with a `disposal` movement.
 */
export async function createDisposal(
  db: Queryable,
  actor: DisposalActor,
  branchId: string,
  input: CreateDisposalRequest,
  now = new Date(),
): Promise<Disposal> {
  const branch = await branchOf(db, branchId);
  const today = businessDate(now, branch.timeZone);
  if (input.disposedOn !== null && input.disposedOn > today) {
    const message = 'The date cannot be in the future';
    throw new ValidationError(message, { issues: [{ path: ['body', 'disposedOn'], message, code: 'custom' }] });
  }
  const id = await withTransaction(db, async (tx) => {
    const date = await postingDate(tx, branch, now);
    const lines = await checkQuarantineLines(tx, branchId, input.lines);
    const value = quarantineValue(lines);
    const [disposalId, ...lineIds] = (await newIds(tx, lines.length + 1)) as [string, ...string[]];
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'DSP', businessDate: date });
    await insertDisposal(tx, {
      id: disposalId,
      number,
      branchId,
      businessDate: date,
      disposedOn: input.disposedOn ?? today,
      method: input.method,
      methodNote: input.methodNote,
      witnesses: input.witnesses,
      authorityReference: input.authorityReference,
      note: input.note,
      value: value.toString(),
      userId: actor.userId,
    });
    const rows = lines.map((line, index) => ({
      ...line,
      id: lineIds[index] as string,
      docLineId: lineIds[index] as string,
    }));
    await insertDisposalLines(tx, disposalId, rows);
    await takeFromQuarantine(tx, {
      branchId,
      businessDate: date,
      docType: 'DSP',
      docId: disposalId,
      movementType: 'disposal',
      userId: actor.userId,
      lines: rows,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'disposal.posted',
      entityId: disposalId,
      data: {
        number,
        method: input.method,
        disposedOn: input.disposedOn ?? today,
        witnesses: input.witnesses.map((witness) => witness.name),
        authorityReference: input.authorityReference,
        lines: rows.length,
        baseUnits: rows.reduce((total, row) => total + row.quantity, 0),
        value: value.toString(),
      },
    });
    return disposalId;
  });
  return getDisposal(db, branchId, id, actor.canSeeCosts);
}
