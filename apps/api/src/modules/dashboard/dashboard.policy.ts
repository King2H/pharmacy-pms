import { Money } from '@pms/shared';

/** A day of the sales report as the dashboard shows it: net sales, the number of sales and the average sale. */
export function daySales(date: string, totals: { netSales: string; saleCount: number }) {
  return {
    date,
    netSales: totals.netSales,
    saleCount: totals.saleCount,
    average: totals.saleCount === 0 ? null : Money.of(totals.netSales).dividedBy(totals.saleCount).toFixed(2),
  };
}

/** Lots and, for a reader who sees costs, their value added up. */
export function lotsOf(totals: readonly { lots: number; value: string | null }[]) {
  const values = totals.map((total) => total.value);
  return {
    lots: totals.reduce((sum, total) => sum + total.lots, 0),
    value: values.some((value) => value === null) ? null : Money.sum(values.map((v) => Money.of(v!))).toFixed(2),
  };
}
