import type { LocationKind, StockLot, StockTransferStatus } from '@pms/shared';
import { AppError } from '../../lib/errors.js';
import { lotRestriction, mayMoveTo } from './stock.policy.js';

export type StockTransferAction = 'edit' | 'post' | 'cancel';

/** Only a draft changes, is posted or is cancelled; a posted transfer is undone by another transfer. */
export function assertCanTransfer(action: StockTransferAction, status: StockTransferStatus): void {
  if (status !== 'draft') {
    const done = { edit: 'changed', post: 'posted', cancel: 'cancelled' }[action];
    throw new AppError('STOCK_TRANSFER_STATUS', `A ${status} stock transfer cannot be ${done}`, { status, action });
  }
}

/**
 * Stock leaving quarantine is a release decision, which needs batches.block (who decides on quarantine), not only
 * inventory.adjust. Moving within quarantine, or into it, is not.
 */
export const releasesFromQuarantine = (from: LocationKind, to: LocationKind) =>
  from === 'quarantine' && to !== 'quarantine';

export interface TransferLineFacts {
  lot?: {
    productId: string;
    expiryDate: string;
    batchStatus: StockLot['batchStatus'];
    /** Base units at the source location. */
    available: number;
  };
  unit?: { productId: string; factor: number; unitActive: boolean };
  quantity: number;
}

export type TransferLineProblem = { field: 'lotId' | 'productUnitId' | 'quantity'; message: string };

/**
 * What is wrong with one line, if anything: the lot must be at the branch with enough at the source, the unit one
 * of its product's, and stock that may not be sold (expired, blocked, recalled) goes only into Quarantine.
 */
export function transferLineProblem(
  line: TransferLineFacts,
  to: LocationKind,
  today: string,
): TransferLineProblem | null {
  const { lot, unit } = line;
  if (!lot) return { field: 'lotId', message: 'No such lot at this branch' };
  if (!unit || !unit.unitActive || unit.productId !== lot.productId) {
    return { field: 'productUnitId', message: "Not an active unit of the lot's product" };
  }
  if (!mayMoveTo(lot, to, today)) {
    const restriction = lotRestriction(lot, today);
    return {
      field: 'lotId',
      message: `${restriction === 'expired' ? 'An expired lot' : `A ${restriction} batch`} goes only into Quarantine`,
    };
  }
  if (line.quantity * unit.factor > lot.available) {
    return { field: 'quantity', message: `Only ${lot.available} base units of this lot are at the source location` };
  }
  return null;
}
