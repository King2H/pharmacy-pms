import { Money, STOCK_LOSS_LINES, type ProfitAndLoss, type StockLossLine } from '@pms/shared';
import type { ExpenseLine, RevenueFigures } from './pnl.repository.js';

export interface PnlFigures {
  revenue: RevenueFigures;
  /** Null without costs.view. */
  costOfSales: string | null;
  stockLosses: { line: StockLossLine; amount: string }[] | null;
  expenses: ExpenseLine[];
  purchaseVat: string;
}

const text = (money: Money) => money.toFixed(2);

/**
 * The P&L from the period's figures (#130): net sales before VAT, less the lot cost of what was sold, gives the gross
 * profit; less stock lost at cost, the expenses and VAT on purchases that is not recovered, the net profit. It
 * reconciles to sales − lot COGS − expenses ± stock written off or found, by construction.
 */
export function profitAndLoss(figures: PnlFigures): Omit<ProfitAndLoss, 'from' | 'to' | 'scope' | 'branch'> {
  const r = figures.revenue;
  const rounding = Money.of(r.salesRounding).minus(Money.of(r.returnsRounding));
  const netSales = Money.of(r.sales).minus(Money.of(r.returns)).plus(rounding);
  const outputVat = Money.of(r.salesVat).minus(Money.of(r.returnsVat));
  const netSalesExVat = netSales.minus(outputVat);
  const expenses = Money.sum(figures.expenses.map((line) => Money.of(line.amount))).plus(Money.of(figures.purchaseVat));
  const base = {
    revenue: {
      sales: r.sales,
      discounts: r.discounts,
      returns: r.returns,
      rounding: text(rounding),
      netSales: text(netSales),
      outputVat: text(outputVat),
      netSalesExVat: text(netSalesExVat),
    },
    expenses: { lines: figures.expenses, purchaseVat: figures.purchaseVat, total: text(expenses) },
  };
  if (figures.costOfSales === null || figures.stockLosses === null) {
    return {
      ...base,
      costsShown: false,
      costOfSales: null,
      grossProfit: null,
      grossMarginPercent: null,
      stockLosses: null,
      netProfit: null,
    };
  }
  const grossProfit = netSalesExVat.minus(Money.of(figures.costOfSales));
  const losses = new Map(figures.stockLosses.map((loss) => [loss.line, loss.amount]));
  const lines = STOCK_LOSS_LINES.filter((line) => losses.has(line)).map((line) => ({
    line,
    amount: losses.get(line)!,
  }));
  const lost = Money.sum(lines.map((line) => Money.of(line.amount)));
  return {
    ...base,
    costsShown: true,
    costOfSales: figures.costOfSales,
    grossProfit: text(grossProfit),
    grossMarginPercent: netSalesExVat.isZero()
      ? null
      : grossProfit.times(100).dividedBy(netSalesExVat.toFixed(2)).toFixed(1),
    stockLosses: { lines, total: text(lost) },
    netProfit: text(grossProfit.minus(lost).minus(expenses)),
  };
}
