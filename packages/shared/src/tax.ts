import { addDays, DateError, daysBetween, gregorianMonthLength, parseIsoDate, toIsoDate } from './dates.js';
import { ethiopianFiscalYearRange, ethiopianMonthLength, fromEthiopian, PAGUME, toEthiopian } from './ethiopianDate.js';
import { Money } from './money.js';

/**
 * Tax regimes and dated rates (#129, ADR-0013): the rules a document applies are the ones in force on its business
 * date, and a change takes effect from a later day. The API and the web share these rules and the periods of the
 * tax summary.
 */

/** The date of the first rules, before any document (migration 0043 and setup). */
export const TAX_RULES_START = '2000-01-01';

export const TAX_REGIMES = ['vat', 'turnover_tax', 'presumptive'] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];

export const TAX_RATE_KINDS = ['vat', 'turnover_tax', 'withholding'] as const;
export type TaxRateKind = (typeof TAX_RATE_KINDS)[number];

/** A rule from a date: the one with the latest date on or before a day is in force that day. */
export interface DatedRule {
  effectiveFrom: string;
}

/** The rule in force on `day`, if any. The rules may come in any order. */
export function ruleOn<R extends DatedRule>(rules: readonly R[], day: string): R | undefined {
  let found: R | undefined;
  for (const rule of rules) {
    if (rule.effectiveFrom <= day && (!found || rule.effectiveFrom > found.effectiveFrom)) found = rule;
  }
  return found;
}

/** Whether a rule is superseded, in force or scheduled on `today`, among the rules of its kind. */
export function ruleStatus<R extends DatedRule>(
  rule: R,
  rules: readonly R[],
  today: string,
): 'superseded' | 'in_force' | 'scheduled' {
  if (rule.effectiveFrom > today) return 'scheduled';
  return ruleOn(rules, today) === rule ? 'in_force' : 'superseded';
}

/** A change starts tomorrow at the earliest: today's documents keep the rules they were made under. */
export function earliestChange(today: string): string {
  return addDays(today, 1);
}

/** A regime starts on the first day of a tax period: a Gregorian or an Ethiopian month. */
export function isTaxPeriodStart(iso: string): boolean {
  return parseIsoDate(iso).day === 1 || toEthiopian(iso).day === 1;
}

export type TaxCalendar = 'gregorian' | 'ethiopian';

/**
 * A period of the tax summary: a month of either calendar, an Ethiopian fiscal year (from Hamle 1), or any range of
 * days (#140).
 */
export type TaxPeriod =
  | { period: 'month'; calendar: TaxCalendar; year: number; month: number }
  | { period: 'fiscal_year'; year: number }
  | { period: 'range'; from: string; to: string };

/** The longest range the tax summary shows by day; a longer one is shown by Ethiopian month. */
export const TAX_SUMMARY_DAILY_DAYS = 62;

/** The Ethiopian months a range touches, each cut to the range. */
function ethiopianMonthsOver(from: string, to: string): DateRange[] {
  const rows: DateRange[] = [];
  for (let start = from; start <= to;) {
    const { year, month } = toEthiopian(start);
    const end = fromEthiopian({ year, month, day: ethiopianMonthLength(year, month) });
    rows.push({ from: start, to: end < to ? end : to });
    start = addDays(end, 1);
  }
  return rows;
}

export interface DateRange {
  from: string;
  to: string;
}

/**
 * The dates of a summary period and its rows: the days of a month, the Ethiopian months of a fiscal year (Pagume
 * included), and for a range its days, or its Ethiopian months when it is longer than two months.
 */
export function taxPeriodRows(period: TaxPeriod): { range: DateRange; rows: DateRange[] } {
  if (period.period === 'fiscal_year') {
    const { start, end } = ethiopianFiscalYearRange(period.year);
    return { range: { from: start, to: end }, rows: ethiopianMonthsOver(start, end) };
  }
  if (period.period === 'range') {
    const { from, to } = period;
    if (from > to) throw new DateError(`The range ends before it starts: ${from} to ${to}`);
    const length = daysBetween(from, to) + 1;
    const rows =
      length <= TAX_SUMMARY_DAILY_DAYS
        ? Array.from({ length }, (_, i) => ({ from: addDays(from, i), to: addDays(from, i) }))
        : ethiopianMonthsOver(from, to);
    return { range: { from, to }, rows };
  }
  const { calendar, year, month } = period;
  const maxMonth = calendar === 'ethiopian' ? PAGUME : 12;
  if (!Number.isInteger(month) || month < 1 || month > maxMonth) throw new DateError(`Not a month: ${month}`);
  const from = calendar === 'ethiopian' ? fromEthiopian({ year, month, day: 1 }) : toIsoDate({ year, month, day: 1 });
  const length = calendar === 'ethiopian' ? ethiopianMonthLength(year, month) : gregorianMonthLength(year, month);
  const rows = Array.from({ length }, (_, i) => {
    const day = addDays(from, i);
    return { from: day, to: day };
  });
  return { range: { from, to: addDays(from, length - 1) }, rows };
}

/** The regimes in force over a range, each with the days it covers, in date order. */
export function regimesOver<R extends DatedRule & { regime: TaxRegime }>(
  regimes: readonly R[],
  range: DateRange,
): { regime: TaxRegime; from: string; to: string }[] {
  const starts = regimes
    .filter((r) => r.effectiveFrom > range.from && r.effectiveFrom <= range.to)
    .map((r) => r.effectiveFrom)
    .sort();
  const spans: { regime: TaxRegime; from: string; to: string }[] = [];
  [range.from, ...starts].forEach((from, i, all) => {
    const regime = ruleOn(regimes, from)?.regime;
    const next = all[i + 1];
    const to = next ? addDays(next, -1) : range.to;
    if (!regime) return;
    const last = spans.at(-1);
    if (last && last.regime === regime) last.to = to;
    else spans.push({ regime, from, to });
  });
  return spans;
}

/**
 * Turnover tax on a day's net sales (tax included, returns taken off) at the rate in force that day, on the days
 * the turnover-tax regime is in force; not rounded, so a period adds its days up before rounding.
 */
export function turnoverTaxOn(
  day: string,
  netSales: Money,
  regimes: readonly (DatedRule & { regime: TaxRegime })[],
  rates: readonly (DatedRule & { ratePercent: string })[],
): Money {
  if (ruleOn(regimes, day)?.regime !== 'turnover_tax') return Money.zero;
  const rate = ruleOn(rates, day)?.ratePercent;
  return rate === undefined ? Money.zero : netSales.percent(rate);
}
