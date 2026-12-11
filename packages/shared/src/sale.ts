import { Money } from './money.js';

/**
 * The arithmetic of a counter sale (#87, FR-POS-2, FR-POS-6), shared by the API, which records it, and the counter
 * screen, which shows the same figures before the sale is sent.
 *
 * Shelf prices include any tax: a line costs quantity × unit price, and the tax on it is the share of that amount
 * the rate stands for (ADR-0006: the rate and the amount are kept on the line). Cash totals may be rounded to the
 * increment of `pos.cash_rounding`, as a separate rounding amount, when cash is among the payments.
 */

export type SaleTaxCategory = 'standard' | 'exempt' | 'zero_rated';

/** What the organization's tax set-up says about sales (ADR-0013): VAT on standard-rated goods if registered. */
export interface SalesTax {
  vatRegistered: boolean;
  /** The VAT rate in percent ("15"). */
  vatRatePercent: string;
}

/** The rate, in percent, a line in this tax category pays: "0" for exempt and zero-rated goods or without VAT. */
export function saleTaxRate(category: SaleTaxCategory, tax: SalesTax): string {
  return tax.vatRegistered && category === 'standard' ? tax.vatRatePercent : '0';
}

/** The tax included in a tax-inclusive amount: amount × rate ÷ (100 + rate), to the santim. */
export function includedTax(amount: Money, ratePercent: string): Money {
  const rate = Money.of(ratePercent);
  if (rate.isZero()) return Money.zero;
  return amount.times(ratePercent).dividedBy(Money.of(100).plus(rate).toString()).round();
}

export interface SaleLineInput {
  /** Price of one of the unit sold, tax included. */
  unitPrice: string;
  /** How many of the unit. */
  quantity: number;
  taxRate: string;
}

export interface SaleLineTotals {
  lineTotal: Money;
  taxAmount: Money;
}

export interface SaleTotals {
  lines: SaleLineTotals[];
  /** The lines added up, tax included. */
  subtotal: Money;
  taxTotal: Money;
  /** What cash rounding added (or, if negative, took off). */
  rounding: Money;
  /** What the customer pays: subtotal + rounding. */
  total: Money;
}

/**
 * A sale's figures. `cashRounding` is the increment cash totals round to ("0.50", "1.00"); pass it only when cash
 * is among the payments, and null otherwise.
 */
export function saleTotals(lines: readonly SaleLineInput[], cashRounding: string | null): SaleTotals {
  const priced = lines.map((line) => {
    const lineTotal = Money.of(line.unitPrice).times(line.quantity).round();
    return { lineTotal, taxAmount: includedTax(lineTotal, line.taxRate) };
  });
  const subtotal = Money.sum(priced.map((line) => line.lineTotal));
  const total = cashRounding === null ? subtotal : subtotal.roundToIncrement(Money.of(cashRounding));
  return {
    lines: priced,
    subtotal,
    taxTotal: Money.sum(priced.map((line) => line.taxAmount)),
    rounding: total.minus(subtotal),
    total,
  };
}

/** The change given for a cash payment: what was handed over beyond the amount paid. Null if it is not enough. */
export function changeDue(amount: string, tendered: string): Money | null {
  const change = Money.of(tendered).minus(Money.of(amount));
  return change.isNegative() ? null : change;
}

/** What the payments add up to, and whether that is exactly the total: no more, no less. */
export function paymentBalance(total: Money, amounts: readonly string[]): { paid: Money; balanced: boolean } {
  const paid = Money.sum(amounts.map((amount) => Money.of(amount)));
  return { paid, balanced: paid.equals(total) };
}
