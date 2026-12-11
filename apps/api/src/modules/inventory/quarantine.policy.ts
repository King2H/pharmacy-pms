import type { LocationKind, QuarantineReason, StockLot } from '@pms/shared';
import { lotRestriction } from './stock.policy.js';

/** A lot at a location of the branch, as a document leaving Quarantine names it. */
export interface QuarantineLineFacts {
  location: { kind: LocationKind; isActive: boolean };
  /** Base units of the lot at the location. */
  available: number;
}

export type QuarantineLineProblem = { field: 'lotId' | 'locationId' | 'quantity'; message: string };

/**
 * What is wrong with one line of a disposal or a return to the supplier (#68), if anything. Both take stock only
 * from a Quarantine location of the branch (ADR-0004): stock anywhere else is moved there first, so whatever leaves
 * the pharmacy has been held back and looked at. And the stock must be there.
 */
export function quarantineLineProblem(
  facts: QuarantineLineFacts | undefined,
  quantity: number,
): QuarantineLineProblem | null {
  if (!facts) return { field: 'lotId', message: 'No such lot at this branch' };
  if (facts.location.kind !== 'quarantine' || !facts.location.isActive) {
    return { field: 'locationId', message: 'Only stock in Quarantine is disposed of or returned; move it there first' };
  }
  if (quantity > facts.available) {
    return { field: 'quantity', message: `Only ${facts.available} base units of this lot are in this location` };
  }
  return null;
}

/** Why stock in Quarantine is held there: the batch's status, then its expiry; otherwise it was only moved there. */
export function quarantineReason(
  lot: { expiryDate: string; batchStatus: StockLot['batchStatus'] },
  today: string,
): QuarantineReason {
  return lotRestriction(lot, today) ?? 'held';
}
