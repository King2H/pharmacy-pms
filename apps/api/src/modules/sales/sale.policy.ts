import type { PaymentMethodKind, ProductClass } from '@pms/shared';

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
 * needs a prescription (dispensing comes with M5), or the unit has no price in force.
 */
export function lineProblem(unit: SellableUnit, price: string | undefined): LineProblem | null {
  if (!unit.productActive || !unit.unitActive || !unit.unitSellable) return 'unit_not_sellable';
  if (unit.productClass !== 'otc') return 'prescription_required';
  return price === undefined ? 'price_missing' : null;
}

export interface PayingMethod {
  kind: PaymentMethodKind;
  requiresReference: boolean;
  isActive: boolean;
}

export type PaymentProblem =
  'method_inactive' | 'credit_not_offered' | 'reference_required' | 'tendered_not_cash' | 'tendered_too_little';

/**
 * Why a payment cannot be taken, if it cannot. Customer credit waits for credit sales (#93). Only cash is tendered,
 * and never less than it pays; a method that requires a reference gets one.
 */
export function paymentProblem(
  method: PayingMethod,
  payment: { reference: string | null; tendered: string | null },
  tenderedEnough: boolean,
): PaymentProblem | null {
  if (!method.isActive) return 'method_inactive';
  if (method.kind === 'credit') return 'credit_not_offered';
  if (method.requiresReference && payment.reference === null) return 'reference_required';
  if (payment.tendered !== null && method.kind !== 'cash') return 'tendered_not_cash';
  if (payment.tendered !== null && !tenderedEnough) return 'tendered_too_little';
  return null;
}
