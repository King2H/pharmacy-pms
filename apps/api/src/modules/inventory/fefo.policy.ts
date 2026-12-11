import { addDays } from '@pms/shared';
import { isSellable, stockRestriction, type StockPosition, type StockRestriction } from './stock.policy.js';

/** A lot's stock at one location: a candidate for allocation. */
export type CandidateLot = StockPosition;

/** Base units taken from one lot at one location, at that lot's cost. */
export interface Allocation {
  lotId: string;
  locationId: string;
  quantity: number;
  unitCost: string;
}

/**
 * Why a chosen lot cannot be sold: held back (FR-BAT-3), not at a sellable location, or expiring within the days of
 * `expiry.sale_block_days` (ADR-0007 §5).
 */
export type NotSellable = StockRestriction | 'not_sellable_location' | 'near_expiry';

export type AllocationResult =
  | {
      ok: true;
      allocations: Allocation[];
      /** The chosen lot differs from what FEFO picks first: an override (G5), needing permission and a reason. */
      overridden: boolean;
      /** What FEFO would have taken first. */
      fefoFirst: Allocation;
    }
  | { ok: false; problem: 'insufficient'; available: number }
  | { ok: false; problem: 'chosen_lot_missing' }
  | { ok: false; problem: 'chosen_lot_not_sellable'; restriction: NotSellable };

const order = (a: CandidateLot, b: CandidateLot) =>
  a.expiryDate.localeCompare(b.expiryDate) ||
  a.receivedAt.localeCompare(b.receivedAt) ||
  a.lotId.localeCompare(b.lotId) ||
  a.locationId.localeCompare(b.locationId);

const sameStock = (a: { lotId: string; locationId: string }, b: { lotId: string; locationId: string }) =>
  a.lotId === b.lotId && a.locationId === b.locationId;

function take(lots: readonly CandidateLot[], quantity: number): Allocation[] {
  const allocations: Allocation[] = [];
  let left = quantity;
  for (const lot of lots) {
    if (left === 0) break;
    const taken = Math.min(left, lot.quantity);
    allocations.push({ lotId: lot.lotId, locationId: lot.locationId, quantity: taken, unitCost: lot.unitCost });
    left -= taken;
  }
  return allocations;
}

/** Whether a lot expires too soon to sell: before today + `expiry.sale_block_days`; never when that is null. */
function nearExpiryRule(today: string, saleBlockDays: number | null): (lot: CandidateLot) => boolean {
  const blockedBefore = saleBlockDays === null ? null : addDays(today, saleBlockDays);
  return (lot) => blockedBefore !== null && lot.expiryDate < blockedBefore;
}

/**
 * The lots a sale may take, in the order FEFO takes them: sellable (FR-BAT-3), holding stock, and not expiring within
 * `saleBlockDays`. The counter shows what is left and the nearest expiry from the same list (#88).
 */
export function sellableLots(
  candidates: readonly CandidateLot[],
  today: string,
  saleBlockDays: number | null = null,
): CandidateLot[] {
  const nearExpiry = nearExpiryRule(today, saleBlockDays);
  return candidates.filter((lot) => lot.quantity > 0 && isSellable(lot, today) && !nearExpiry(lot)).sort(order);
}

/**
 * FEFO allocation (FR-BAT-2, Phase 1 §7.4): a quantity in base units taken from the sellable lots (at a sellable
 * location, not expired, recalled, blocked or quarantined), the first to expire first, then the oldest, splitting
 * across lots as needed. A chosen lot (G5: the opened strip, the pack in hand) is taken first and the rest by FEFO;
 * it must itself be sellable, whoever chooses it. Choosing what FEFO would take anyway is no override. With
 * `saleBlockDays`, lots expiring within that many days are not sold either (`expiry.sale_block_days`).
 */
export function allocate(
  candidates: readonly CandidateLot[],
  quantity: number,
  today: string,
  chosen?: { lotId: string; locationId: string },
  saleBlockDays: number | null = null,
): AllocationResult {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new Error(`Allocate a whole number of base units, not ${quantity}`);
  const nearExpiry = nearExpiryRule(today, saleBlockDays);
  const sellable = sellableLots(candidates, today, saleBlockDays);
  const available = sellable.reduce((sum, lot) => sum + lot.quantity, 0);
  if (chosen) {
    const lot = candidates.find((candidate) => sameStock(candidate, chosen) && candidate.quantity > 0);
    if (!lot) return { ok: false, problem: 'chosen_lot_missing' };
    if (!isSellable(lot, today) || nearExpiry(lot)) {
      return {
        ok: false,
        problem: 'chosen_lot_not_sellable',
        restriction: stockRestriction(lot, today) ?? (nearExpiry(lot) ? 'near_expiry' : 'not_sellable_location'),
      };
    }
  }
  if (available < quantity) return { ok: false, problem: 'insufficient', available };
  const fefoFirst = take(sellable, 1)[0] as Allocation;
  if (!chosen || sameStock(chosen, fefoFirst)) {
    return { ok: true, allocations: take(sellable, quantity), overridden: false, fefoFirst };
  }
  const first = sellable.find((lot) => sameStock(lot, chosen)) as CandidateLot;
  const rest = sellable.filter((lot) => lot !== first);
  return { ok: true, allocations: take([first, ...rest], quantity), overridden: true, fefoFirst };
}
