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

/**
 * The tax rules a sale applies, in force on its business date (ADR-0013, #129): VAT on standard-rated goods under
 * the VAT regime; no tax line under turnover tax or presumptive tax.
 */
export interface SalesTax {
  /** Whether the VAT regime is in force. */
  vatRegistered: boolean;
  /** The VAT rate in force, in percent ("15"). */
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

/** A discount as the counter enters it: a percent of the amount, or an amount of birr. */
export type Discount = { percent: string } | { amount: string };

export interface SaleLineInput {
  /** Price of one of the unit sold, tax included. */
  unitPrice: string;
  /** How many of the unit. */
  quantity: number;
  taxRate: string;
  /** The line's own discount, if any. */
  discount?: Discount | null;
}

export interface SaleLineTotals {
  /** quantity × unit price, before any discount. */
  gross: Money;
  /** The line's own discount. */
  discount: Money;
  /** The line's share of the sale discount. */
  saleDiscount: Money;
  /** gross − discount − saleDiscount: what the line is sold for, tax included. */
  lineTotal: Money;
  taxAmount: Money;
}

export interface SaleTotals {
  lines: SaleLineTotals[];
  /** The lines before discounts. */
  gross: Money;
  /** Every discount, line and sale. */
  discountTotal: Money;
  /** The lines added up after discounts, tax included. */
  subtotal: Money;
  taxTotal: Money;
  /** What cash rounding added (or, if negative, took off). */
  rounding: Money;
  /** What the customer pays: subtotal + rounding. */
  total: Money;
  /** Lines whose own discount is more than the line: those lines are taken at no discount. */
  excessiveLines: number[];
  /** The sale discount is more than the lines after their discounts: it is taken as none. */
  excessiveSaleDiscount: boolean;
}

/** What a discount takes off `amount`: a percent of it to the santim, or the amount given. */
export function discountOf(amount: Money, discount: Discount | null | undefined): Money {
  if (!discount) return Money.zero;
  return 'percent' in discount ? amount.percent(discount.percent).round() : Money.of(discount.amount);
}

/**
 * A sale's figures. Each line's own discount comes off the line; the sale discount comes off what is left, spread
 * over the lines in proportion to it so each line keeps its own tax (ADR-0006). `cashRounding` is the increment
 * cash totals round to ("0.50", "1.00"); pass it only when cash is among the payments, and null otherwise.
 */
export function saleTotals(
  lines: readonly SaleLineInput[],
  cashRounding: string | null,
  saleDiscount: Discount | null = null,
): SaleTotals {
  const excessiveLines: number[] = [];
  const own = lines.map((line, index) => {
    const gross = Money.of(line.unitPrice).times(line.quantity).round();
    let discount = discountOf(gross, line.discount);
    if (discount.greaterThan(gross)) {
      excessiveLines.push(index);
      discount = Money.zero;
    }
    return { gross, discount, net: gross.minus(discount) };
  });
  const net = Money.sum(own.map((line) => line.net));
  let saleOff = discountOf(net, saleDiscount);
  const excessiveSaleDiscount = saleOff.greaterThan(net);
  if (excessiveSaleDiscount || net.isZero()) saleOff = Money.zero;
  const shares = saleOff.isZero()
    ? own.map(() => Money.zero)
    : saleOff.allocate(own.map((line) => Number(line.net.toFixed().replace('.', ''))));
  const totals = own.map((line, index) => {
    const share = shares[index] as Money;
    const lineTotal = line.net.minus(share);
    return {
      gross: line.gross,
      discount: line.discount,
      saleDiscount: share,
      lineTotal,
      taxAmount: includedTax(lineTotal, lines[index]!.taxRate),
    };
  });
  const subtotal = Money.sum(totals.map((line) => line.lineTotal));
  const total = cashRounding === null ? subtotal : subtotal.roundToIncrement(Money.of(cashRounding));
  const gross = Money.sum(totals.map((line) => line.gross));
  return {
    lines: totals,
    gross,
    discountTotal: gross.minus(subtotal),
    subtotal,
    taxTotal: Money.sum(totals.map((line) => line.taxAmount)),
    rounding: total.minus(subtotal),
    total,
    excessiveLines,
    excessiveSaleDiscount,
  };
}

/**
 * The largest share of a line's price taken off by discounts, in percent to 2 places ("12.50"): what a role's
 * discount limit is held against (G17), so a sale discount cannot pass a limit a line discount could not.
 */
export function discountPercent(totals: SaleTotals): string {
  const percents = totals.lines.map((line) =>
    line.gross.isZero()
      ? Money.zero
      : line.discount.plus(line.saleDiscount).times(100).dividedBy(line.gross.toString()),
  );
  return Money.max(Money.zero, ...percents)
    .round()
    .toFixed();
}

/** Whether every line's discount is within `limitPercent` of its price; a null limit is no limit. */
export function withinDiscountLimit(totals: SaleTotals, limitPercent: string | null): boolean {
  if (limitPercent === null) return true;
  return totals.lines.every(
    (line) => !line.discount.plus(line.saleDiscount).greaterThan(line.gross.percent(limitPercent)),
  );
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
