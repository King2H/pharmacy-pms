import {
  addDays,
  earliestChange,
  isTaxPeriodStart,
  Money,
  regimesOver,
  ruleOn,
  turnoverTaxOn,
  type DateRange,
  type TaxRegime,
  type TaxSummary,
  type TaxSummaryRow,
} from '@pms/shared';
import type { DailyInputVat, DailySales } from './tax.repository.js';

/**
 * Why a change may not start on `effectiveFrom`, given today's date: `past` when it is not after today, `period`
 * when a regime does not start on the first day of a Gregorian or Ethiopian month (ADR-0013 rule 7).
 */
export function changeDateRefusal(
  effectiveFrom: string,
  today: string,
  kind: 'regime' | 'rate',
): 'past' | 'period' | null {
  if (effectiveFrom < earliestChange(today)) return 'past';
  if (kind === 'regime' && !isTaxPeriodStart(effectiveFrom)) return 'period';
  return null;
}

/** The first day a regime may start from `today`: tomorrow or later, the first of a Gregorian or Ethiopian month. */
export function earliestRegimeStart(today: string): string {
  let day = earliestChange(today);
  while (!isTaxPeriodStart(day)) day = addDays(day, 1);
  return day;
}

type Figures = Omit<TaxSummaryRow, 'from' | 'to'>;

const zeroFigures = {
  sales: Money.zero,
  returns: Money.zero,
  salesVat: Money.zero,
  returnsVat: Money.zero,
  inputVat: Money.zero,
  turnoverTax: Money.zero,
};
type Sums = typeof zeroFigures;

function add(a: Sums, b: Sums): Sums {
  return {
    sales: a.sales.plus(b.sales),
    returns: a.returns.plus(b.returns),
    salesVat: a.salesVat.plus(b.salesVat),
    returnsVat: a.returnsVat.plus(b.returnsVat),
    inputVat: a.inputVat.plus(b.inputVat),
    turnoverTax: a.turnoverTax.plus(b.turnoverTax),
  };
}

function figures(sums: Sums): Figures {
  const outputVat = sums.salesVat.minus(sums.returnsVat);
  return {
    sales: sums.sales.toFixed(),
    returns: sums.returns.toFixed(),
    netSales: sums.sales.minus(sums.returns).toFixed(),
    outputVat: outputVat.toFixed(),
    inputVat: sums.inputVat.toFixed(),
    vatDifference: outputVat.minus(sums.inputVat).toFixed(),
    turnoverTax: sums.turnoverTax.round().toFixed(),
  };
}

/**
 * The summary's rows and totals: each row adds up its days; turnover tax is each day's net sales at that day's rate,
 * on the days that regime is in force, rounded per row. The totals add up the rows, so they match what is shown.
 */
export function summarize(
  range: DateRange,
  rows: readonly DateRange[],
  sales: readonly DailySales[],
  inputVat: readonly DailyInputVat[],
  rules: {
    regimes: readonly { effectiveFrom: string; regime: TaxRegime }[];
    turnoverRates: readonly { effectiveFrom: string; ratePercent: string }[];
  },
): Pick<TaxSummary, 'from' | 'to' | 'regimes' | 'rows' | 'totals'> {
  const byDay = new Map<string, Sums>();
  const dayOf = (day: string) => byDay.get(day) ?? zeroFigures;
  for (const s of sales) {
    const net = Money.of(s.sales).minus(Money.of(s.returns));
    byDay.set(
      s.day,
      add(dayOf(s.day), {
        ...zeroFigures,
        sales: Money.of(s.sales),
        returns: Money.of(s.returns),
        salesVat: Money.of(s.salesVat),
        returnsVat: Money.of(s.returnsVat),
        turnoverTax: turnoverTaxOn(s.day, net, rules.regimes, rules.turnoverRates),
      }),
    );
  }
  for (const v of inputVat) {
    const vat = Money.of(v.supplierInvoices).minus(Money.of(v.creditNotes)).plus(Money.of(v.expenses));
    byDay.set(v.day, add(dayOf(v.day), { ...zeroFigures, inputVat: vat }));
  }
  let total = zeroFigures;
  const summaryRows = rows.map((row) => {
    let sums = zeroFigures;
    for (const [day, daySums] of byDay) if (day >= row.from && day <= row.to) sums = add(sums, daySums);
    sums = { ...sums, turnoverTax: sums.turnoverTax.round() };
    total = add(total, sums);
    return { ...row, ...figures(sums) };
  });
  return {
    ...range,
    regimes: regimesOver(rules.regimes, range),
    rows: summaryRows,
    totals: figures(total),
  };
}

/** The regime in force on a day; none only before setup. */
export function regimeOn(regimes: readonly { effectiveFrom: string; regime: TaxRegime }[], day: string): TaxRegime {
  return ruleOn(regimes, day)?.regime ?? 'turnover_tax';
}
