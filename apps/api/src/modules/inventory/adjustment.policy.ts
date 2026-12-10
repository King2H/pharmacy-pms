import { Money, type LocationKind, type StockLot } from '@pms/shared';
import { lotRestriction, mayLeave, mayMoveTo, stockRestriction } from './stock.policy.js';

export interface AdjustmentLineFacts {
  /** The lot at the line's location, or the new batch's state for found stock (available 0). */
  lot?: {
    productId: string;
    expiryDate: string;
    batchStatus: StockLot['batchStatus'];
    /** Base units of the lot at the location. */
    available: number;
  };
  location?: { kind: LocationKind };
  unit?: { productId: string; factor: number; unitActive: boolean };
  mfgDate?: string | null;
  /** In the unit: above zero in, below zero out. */
  quantity: number;
}

export type AdjustmentLineProblem = {
  field: 'lotId' | 'locationId' | 'productUnitId' | 'quantity' | 'mfgDate';
  message: string;
};

const RESTRICTED = {
  expired: 'Expired stock',
  recalled: 'A recalled batch',
  blocked: 'A blocked batch',
  quarantined: 'Stock in Quarantine',
} as const;

/**
 * What is wrong with one line, if anything (#65). The location and lot are the branch's, the unit one of the lot's
 * product's. Stock taken out must be there, and held-back stock (expired, recalled, blocked or in quarantine) only
 * leaves by a disposal or a supplier return (FR-BAT-3); held-back stock added goes only into Quarantine.
 */
export function adjustmentLineProblem(line: AdjustmentLineFacts, today: string): AdjustmentLineProblem | null {
  const { lot, location, unit } = line;
  if (!location) return { field: 'locationId', message: 'Not an active location of this branch' };
  if (!lot) return { field: 'lotId', message: 'No such lot at this branch' };
  if (!unit || !unit.unitActive || unit.productId !== lot.productId) {
    return { field: 'productUnitId', message: "Not an active unit of the lot's product" };
  }
  if (line.mfgDate && line.mfgDate >= lot.expiryDate) {
    return { field: 'mfgDate', message: 'Made before it expires' };
  }
  const base = line.quantity * unit.factor;
  if (base < 0) {
    const restriction = stockRestriction({ ...lot, location }, today);
    if (!mayLeave({ ...lot, location }, 'adjustment', today) && restriction) {
      return {
        field: 'lotId',
        message: `${RESTRICTED[restriction]} leaves only by a disposal or a return to the supplier`,
      };
    }
    if (-base > lot.available) {
      return { field: 'quantity', message: `Only ${lot.available} base units of this lot are at this location` };
    }
  } else if (!mayMoveTo(lot, location.kind, today)) {
    const restriction = lotRestriction(lot, today) as keyof typeof RESTRICTED;
    return { field: 'locationId', message: `${RESTRICTED[restriction]} goes only into Quarantine` };
  }
  return null;
}

/** An adjustment's value: every line at its lot's cost, stock in and out alike (what a thief or a typo is worth). */
export function adjustmentValue(lines: readonly { baseQuantity: number; unitCost: string }[]): Money {
  return Money.sum(lines.map((line) => Money.of(line.unitCost).times(Math.abs(line.baseQuantity))));
}

/** Above the user's limit (null: none), someone else approves it (ADR-0010). */
export const needsApproval = (value: Money, limit: string | null): boolean =>
  limit !== null && value.greaterThan(Money.of(limit));
