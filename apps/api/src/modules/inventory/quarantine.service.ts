import { businessDate, Money, type QuarantineLineInput, type QuarantineLot } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { ValidationError } from '../../lib/errors.js';
import { findBranch } from '../organization/index.js';
import { documentRefs, type DocumentRefLookups } from './documentRefs.js';
import { postMovements } from './ledger.service.js';
import { quarantineLineProblem, quarantineReason } from './quarantine.policy.js';
import { findQuarantineLotFacts, findQuarantineStock, lotAtKey } from './quarantine.repository.js';

/**
 * The way out of Quarantine (#68, ADR-0004): disposals (here) and returns to the supplier (purchasing) check their
 * lines and take the stock through these functions, inside the transaction that posts them.
 */

/** A line checked against the branch as it is now, priced at its lot's cost. */
export interface CheckedQuarantineLine extends QuarantineLineInput {
  unitCost: string;
}

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/** Checks every line (`quarantineLineProblem`); the first wrong one fails with its field, under `lines`. */
export async function checkQuarantineLines(
  db: Queryable,
  branchId: string,
  lines: readonly QuarantineLineInput[],
): Promise<CheckedQuarantineLine[]> {
  const facts = await findQuarantineLotFacts(db, branchId, lines);
  return lines.map((line, index) => {
    const lot = facts.get(lotAtKey(line.lotId, line.locationId));
    const problem = quarantineLineProblem(lot, line.quantity);
    if (problem) throw fieldError(problem.message, ['lines', index, problem.field]);
    return { ...line, unitCost: (lot as { unitCost: string }).unitCost };
  });
}

/** What the lines are worth at their lots' cost. */
export const quarantineValue = (lines: readonly { quantity: number; unitCost: string }[]): Money =>
  Money.sum(lines.map((line) => Money.of(line.unitCost).times(line.quantity)));

/** Takes the lines' stock out of Quarantine: one movement per line, at the lot's cost. */
export async function takeFromQuarantine(
  tx: Queryable,
  document: {
    branchId: string;
    businessDate: string;
    docType: 'DSP' | 'SUR';
    docId: string;
    movementType: 'disposal' | 'supplier_return';
    userId: string | null;
    lines: readonly (CheckedQuarantineLine & { docLineId: string })[];
  },
): Promise<void> {
  await postMovements(
    tx,
    document.lines.map((line) => ({
      branchId: document.branchId,
      lotId: line.lotId,
      locationId: line.locationId,
      qtyDelta: -line.quantity,
      movementType: document.movementType,
      unitCost: line.unitCost,
      docType: document.docType,
      docId: document.docId,
      docLineId: line.docLineId,
      businessDate: document.businessDate,
    })),
    document.userId,
  );
}

/**
 * Use case: what waits in the branch's Quarantine locations, first to expire first, with why it is held and the
 * document that brought each lot in. Costs only for those who may see them.
 */
export async function quarantineStock(
  db: Queryable,
  lookups: DocumentRefLookups,
  branchId: string,
  options: { withCost: boolean; now?: Date },
): Promise<QuarantineLot[]> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  const today = businessDate(options.now ?? new Date(), branch.timeZone);
  const rows = await findQuarantineStock(db, branchId);
  const refOf = await documentRefs(db, lookups, rows);
  return rows.map(({ docType, docId, unitCost, ...row }) => ({
    ...row,
    reason: quarantineReason(row, today),
    unitCost: options.withCost ? unitCost : null,
    receivedFrom: refOf({ docType, docId }),
  }));
}
