import { Money, UNREFERENCED_PAYMENT_METHOD_KINDS, type PaymentMethodKind, type ProductClass } from '@pms/shared';

/**
 * What may be sold and paid at the counter (#87). Pure rules: the service gathers the facts and turns a problem into
 * the error that names the line or payment.
 */

export interface SellableUnit {
  productActive: boolean;
  productClass: ProductClass;
  unitActive: boolean;
  unitSellable: boolean;
}

export type LineProblem = 'unit_not_sellable' | 'prescription_required' | 'price_missing';

/**
 * Why a line cannot be sold, if it cannot: the product or unit is switched off or not sold by that unit, the product
 * needs a prescription and the line dispenses none (#112), or the unit has no price in force.
 */
export function lineProblem(unit: SellableUnit, price: string | undefined, dispensed: boolean): LineProblem | null {
  if (!unit.productActive || !unit.unitActive || !unit.unitSellable) return 'unit_not_sellable';
  if (unit.productClass !== 'otc' && !dispensed) return 'prescription_required';
  return price === undefined ? 'price_missing' : null;
}

export interface PayingMethod {
  kind: PaymentMethodKind;
  requiresReference: boolean;
  isActive: boolean;
}

export type PaymentProblem =
  | 'method_inactive'
  | 'reference_required'
  | 'reference_not_taken'
  | 'payer_not_taken'
  | 'tendered_not_cash'
  | 'tendered_too_little';

/**
 * Why a payment cannot be taken, if it cannot. Only cash is tendered, and never less than it pays; a method that
 * requires a reference gets one, and cash and credit take none, nor a payer (#122). Customer credit (#93) is checked against the customer's limit in receivables.
 */
export function paymentProblem(
  method: PayingMethod,
  payment: { reference: string | null; payer?: string | null; tendered: string | null },
  tenderedEnough: boolean,
): PaymentProblem | null {
  if (!method.isActive) return 'method_inactive';
  if (method.requiresReference && payment.reference === null) return 'reference_required';
  if (UNREFERENCED_PAYMENT_METHOD_KINDS.includes(method.kind) && payment.reference !== null)
    return 'reference_not_taken';
  if (UNREFERENCED_PAYMENT_METHOD_KINDS.includes(method.kind) && (payment.payer ?? null) !== null)
    return 'payer_not_taken';
  if (payment.tendered !== null && method.kind !== 'cash') return 'tendered_not_cash';
  if (payment.tendered !== null && !tenderedEnough) return 'tendered_too_little';
  return null;
}

/**
 * The first line a discount takes below what its stock cost (#89), if any: its total after discounts is less than its
 * lots at their cost. A line without a discount is never refused, whatever its price.
 */
export function lineBelowCost(
  lines: readonly { gross: Money; lineTotal: Money; lots: readonly { quantity: number; unitCost: string }[] }[],
): number | null {
  const index = lines.findIndex(
    (line) =>
      !line.lineTotal.equals(line.gross) &&
      line.lineTotal.lessThan(Money.sum(line.lots.map((lot) => Money.of(lot.unitCost).times(lot.quantity)))),
  );
  return index === -1 ? null : index;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Why a paper sale's real time can't be entered (#164), if it can't: it is after the entry, or more than `maxDays`
 * days before it (`pos.late_entry_days`). A time exactly at the limit is accepted.
 */
export function lateEntryProblem(occurredAt: Date, enteredAt: Date, maxDays: number): 'future' | 'too_old' | null {
  if (occurredAt.getTime() > enteredAt.getTime()) return 'future';
  if (enteredAt.getTime() - occurredAt.getTime() > maxDays * DAY_MS) return 'too_old';
  return null;
}
