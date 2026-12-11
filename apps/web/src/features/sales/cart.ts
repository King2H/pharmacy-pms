import {
  AMOUNT_PATTERN,
  changeDue,
  Money,
  saleTotals,
  type CounterProduct,
  type PaymentMethod,
  type SaleTotals,
} from '@pms/shared';

/** One line of the sale being rung up: a product as the counter read it, in one of its units. */
export interface CartLine {
  product: CounterProduct;
  unitId: string;
  quantity: number;
}

const unitOf = (line: CartLine) => line.product.units.find((unit) => unit.id === line.unitId);

/** Base units a line takes. */
export const baseQuantity = (line: CartLine) => line.quantity * (unitOf(line)?.factor ?? 1);

/**
 * Adds a product: the scanned unit if known, else its smallest priced unit. The same product in the same unit adds
 * one to that line instead of a second line. A product with no priced unit is not added (null).
 */
export function addProduct(
  lines: readonly CartLine[],
  product: CounterProduct,
  unitId: string | null,
): CartLine[] | null {
  const unit = product.units.find((u) => u.id === unitId) ?? product.units[0];
  if (!unit) return null;
  const index = lines.findIndex((line) => line.product.id === product.id && line.unitId === unit.id);
  if (index >= 0)
    return lines.map((line, i) => (i === index ? { ...line, product, quantity: line.quantity + 1 } : line));
  return [...lines, { product, unitId: unit.id, quantity: 1 }];
}

/** What is left to sell of the line's product once every line of that product is taken, in base units. */
export function stockLeft(lines: readonly CartLine[], line: CartLine): number {
  const taken = lines.filter((l) => l.product.id === line.product.id).reduce((sum, l) => sum + baseQuantity(l), 0);
  return line.product.sellable - taken;
}

/** The sale's figures as the server will record them (tax is included in prices, so it does not change the total). */
export function cartTotals(lines: readonly CartLine[], cashRounding: string | null): SaleTotals {
  return saleTotals(
    lines.map((line) => ({ unitPrice: unitOf(line)?.price ?? '0', quantity: line.quantity, taxRate: '0' })),
    cashRounding,
  );
}

/** A payment being taken: amounts as typed. */
export interface PaymentRow {
  method: Pick<PaymentMethod, 'id' | 'kind' | 'requiresReference'>;
  amount: string;
  reference: string;
  tendered: string;
}

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.trim().startsWith('-');

/** A typed amount, or none: blank or not an amount. */
export const amountOf = (value: string): Money | null => (isAmount(value) ? Money.of(value.trim()) : null);

/** A single payment with no amount typed pays the whole total. */
export function paymentAmounts(rows: readonly PaymentRow[], total: Money): (Money | null)[] {
  if (rows.length === 1 && rows[0]?.amount.trim() === '') return [total];
  return rows.map((row) => amountOf(row.amount));
}

/** What is still to pay (negative: paid too much). */
export function remaining(rows: readonly PaymentRow[], total: Money): Money {
  return total.minus(Money.sum(paymentAmounts(rows, total).map((amount) => amount ?? Money.zero)));
}

/** The change for a cash row, if what was tendered covers its amount. */
export function changeFor(row: PaymentRow, amount: Money | null): Money | null {
  const tendered = amountOf(row.tendered);
  return amount && tendered ? changeDue(amount.toFixed(), tendered.toFixed()) : null;
}

export type PaymentIssue = 'amount' | 'reference' | 'tendered';

/** What is wrong with each payment row before the sale is sent, if anything. */
export function paymentIssues(rows: readonly PaymentRow[], total: Money): (PaymentIssue | null)[] {
  const amounts = paymentAmounts(rows, total);
  return rows.map((row, index) => {
    const amount = amounts[index];
    if (!amount?.isPositive()) return 'amount';
    if (row.method.requiresReference && row.reference.trim() === '') return 'reference';
    if (row.method.kind === 'cash' && row.tendered.trim() !== '' && changeFor(row, amount) === null) return 'tendered';
    return null;
  });
}
