import type { LocationKind, StockLot } from '@pms/shared';

/**
 * A lot is expired once its expiry date has passed: a day expiry is good through that day, a month expiry through
 * the last day of the month (which is how it is stored).
 */
export const isExpired = (expiryDate: string, today: string) => expiryDate < today;

/** Why a lot's stock is held back, if it is: the batch's status and the expiry first, then where it is. */
export type StockRestriction = 'expired' | 'recalled' | 'blocked' | 'quarantined';

interface LotState {
  expiryDate: string;
  batchStatus: StockLot['batchStatus'];
}

/** What is wrong with the lot itself, wherever it is: expired, recalled or blocked. */
export function lotRestriction(lot: LotState, today: string): Exclude<StockRestriction, 'quarantined'> | null {
  if (lot.batchStatus !== 'ok') return lot.batchStatus;
  return isExpired(lot.expiryDate, today) ? 'expired' : null;
}

/** Why stock of a lot at a location is held back, if it is (FR-BAT-3). */
export function stockRestriction(
  lot: LotState & { location: { kind: LocationKind } },
  today: string,
): StockRestriction | null {
  return lotRestriction(lot, today) ?? (lot.location.kind === 'quarantine' ? 'quarantined' : null);
}

/** The documents that take stock out of the branch's hands. */
export type StockExit = 'sale' | 'adjustment' | 'supplier_return' | 'disposal';

/**
 * The one rule for every document that takes stock out (FR-BAT-3, #64): expired, recalled, blocked or quarantined
 * stock leaves only by a return to the supplier or a disposal. Sales, adjustments and counts (M3–M4) ask here.
 */
export function mayLeave(
  lot: LotState & { location: { kind: LocationKind } },
  exit: StockExit,
  today: string,
): boolean {
  return stockRestriction(lot, today) === null || exit === 'supplier_return' || exit === 'disposal';
}

/**
 * Where a lot may be moved within the branch: held-back stock (expired, recalled, blocked) only into Quarantine,
 * where it waits for a return or disposal. Leaving Quarantine is a release, which the caller authorizes.
 */
export const mayMoveTo = (lot: LotState, to: LocationKind, today: string): boolean =>
  to === 'quarantine' || lotRestriction(lot, today) === null;

/** What may be sold today: at a sellable location, from a batch nobody blocked or recalled, not expired. */
export function isSellable(lot: LotState & { location: { kind: LocationKind } }, today: string): boolean {
  return lot.location.kind === 'sellable' && stockRestriction(lot, today) === null;
}

/**
 * A lot's stock at one location, as the ledger balances hold it. Every question about what a branch holds (what
 * may be sold, what counts towards the reorder level, what FEFO takes) is asked of these, through this policy.
 */
export interface StockPosition {
  lotId: string;
  locationId: string;
  location: { kind: LocationKind };
  expiryDate: string;
  batchStatus: StockLot['batchStatus'];
  /** When the lot came in: among lots expiring the same day, the oldest goes first. */
  receivedAt: string;
  quantity: number;
  unitCost: string;
}

/** Stock the branch can use, wherever it is (counter or store): nothing holds it back. */
export const isUsable = (lot: LotState & { location: { kind: LocationKind } }, today: string): boolean =>
  stockRestriction(lot, today) === null;

/** Base units of the positions that the branch can use (FR-INV-6 counts these against the reorder level). */
export const usableQuantity = (positions: readonly StockPosition[], today: string): number =>
  positions.filter((p) => isUsable(p, today)).reduce((total, p) => total + p.quantity, 0);
