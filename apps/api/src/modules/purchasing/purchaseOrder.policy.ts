import { Money, type PurchaseOrderStatus } from '@pms/shared';
import { AppError } from '../../lib/errors.js';

/**
 * The purchase order lifecycle (#52, FR-PUR-2):
 *
 *   draft ──send──► sent ──(goods receipts, #53)──► partially_received ──close──► closed
 *     │               │                                    (fully received ──────► closed)
 *     └────cancel─────┴──► cancelled
 *
 * Only a draft changes. An order with goods received against it is never cancelled; the rest of it is closed.
 */
export type PurchaseOrderAction = 'edit' | 'send' | 'cancel' | 'close' | 'receive';

const ALLOWED: Record<PurchaseOrderAction, readonly PurchaseOrderStatus[]> = {
  edit: ['draft'],
  send: ['draft'],
  cancel: ['draft', 'sent'],
  close: ['partially_received'],
  receive: ['sent', 'partially_received'],
};

export const NEXT_STATUS = {
  send: 'sent',
  cancel: 'cancelled',
  close: 'closed',
} as const satisfies Record<Exclude<PurchaseOrderAction, 'edit' | 'receive'>, PurchaseOrderStatus>;

export function canDo(action: PurchaseOrderAction, status: PurchaseOrderStatus): boolean {
  return ALLOWED[action].includes(status);
}

export function assertCan(action: PurchaseOrderAction, status: PurchaseOrderStatus): void {
  if (!canDo(action, status)) {
    const done = { edit: 'changed', send: 'sent', cancel: 'cancelled', close: 'closed', receive: 'received against' }[
      action
    ];
    throw new AppError('PURCHASE_ORDER_STATUS', `A ${status.replace('_', ' ')} purchase order cannot be ${done}`, {
      status,
      action,
    });
  }
}

/** quantity × cost of one purchase unit, to 2 places; null without a cost. */
export function lineTotal(quantity: number, estUnitCost: string | null): Money | null {
  return estUnitCost === null ? null : Money.of(estUnitCost).times(quantity).round(2);
}

/** The order's expected total: the lines that have a cost. */
export function orderTotal(lines: readonly { quantity: number; estUnitCost: string | null }[]): Money {
  return Money.sum(lines.flatMap((line) => lineTotal(line.quantity, line.estUnitCost) ?? []));
}

/**
 * How much to order of a product below its reorder level, in base units. The stock position is what is usable plus
 * what is already on order. With a reorder quantity, that; otherwise enough to bring the position up to twice the
 * reorder level. Null when the position is above the reorder level (nothing to order).
 */
export function suggestedBaseQuantity(input: {
  onHand: number;
  onOrder: number;
  reorderLevel: number;
  reorderQty: number | null;
}): number | null {
  const position = input.onHand + input.onOrder;
  if (input.reorderLevel <= 0 || position > input.reorderLevel) return null;
  return input.reorderQty ?? 2 * input.reorderLevel - position;
}

/** Base units in whole purchase units, rounded up: a supplier sells whole boxes. */
export const inPurchaseUnits = (baseQuantity: number, factor: number) => Math.max(1, Math.ceil(baseQuantity / factor));

/** After a receipt: closed when every line has all it asked for (paid units), otherwise partly received. */
export function statusAfterReceiving(
  lines: readonly { quantity: number; factor: number; receivedBaseQty: number }[],
): 'partially_received' | 'closed' {
  return lines.every((line) => line.receivedBaseQty >= line.quantity * line.factor) ? 'closed' : 'partially_received';
}
