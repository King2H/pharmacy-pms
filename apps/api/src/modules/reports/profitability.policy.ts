import { Money } from '@pms/shared';

/** Gross profit over net sales, to one decimal; none when nothing was sold (#136). */
export function marginPercent(netSales: string, grossProfit: string): string | null {
  const net = Money.of(netSales);
  return net.isZero() ? null : Money.of(grossProfit).times(100).dividedBy(net.toFixed(2)).toFixed(1);
}

/**
 * The totals of the profitability report: the rows' revenue with cash rounding, which is in no row, so net sales and
 * gross profit equal the P&L's for the same period; cost of sales is the rows' cost.
 */
export function profitTotals(totals: { netSales: string; costOfSales: string; rounding: string }) {
  const netSales = Money.of(totals.netSales).plus(Money.of(totals.rounding));
  const grossProfit = netSales.minus(Money.of(totals.costOfSales));
  return {
    netSales: netSales.toFixed(2),
    costOfSales: totals.costOfSales,
    grossProfit: grossProfit.toFixed(2),
    marginPercent: marginPercent(netSales.toFixed(2), grossProfit.toFixed(2)),
    rounding: totals.rounding,
  };
}
