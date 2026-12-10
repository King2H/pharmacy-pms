import { Money } from './money.js';

/**
 * Withholding tax on purchases (G25, ADR-0013): when a payment withholds, each invoice it settles whose amount
 * before VAT reaches the threshold has the rate withheld from the part settled, VAT excluded. The rest of the part
 * settled is paid to the supplier. The API applies it; the payment form shows the same figures before saving.
 */
export interface WithholdingRule {
  /** Percent, e.g. '3'. */
  ratePercent: string;
  /** Birr before VAT, e.g. '20000'. */
  threshold: string;
}

export interface InvoiceAmounts {
  subtotal: string;
  amount: string;
}

/** Whether an invoice is large enough for withholding. */
export function withholdingApplies(invoice: InvoiceAmounts, rule: WithholdingRule): boolean {
  return !Money.of(invoice.subtotal).lessThan(Money.of(rule.threshold));
}

/** What is withheld from `settled` birr of an invoice, to 2 places: the rate on the VAT-free share of it. */
export function withholdingOn(settled: string, invoice: InvoiceAmounts, rule: WithholdingRule): Money {
  const amount = Money.of(invoice.amount);
  if (!amount.isPositive() || !withholdingApplies(invoice, rule)) return Money.zero;
  const base = Money.of(settled).times(invoice.subtotal).dividedBy(invoice.amount);
  return base.percent(rule.ratePercent).round();
}
