import { addDays, daysBetween } from './dates.js';
import { PAGUME } from './ethiopianDate.js';
import { taxPeriodRows, type DateRange, type TaxCalendar } from './tax.js';

/** A P&L period (#130): a day, a month of either calendar, an Ethiopian fiscal year, or any range. */
export type PnlPeriodChoice =
  | { kind: 'day'; day: string }
  | { kind: 'month'; calendar: TaxCalendar; year: number; month: number }
  | { kind: 'fiscal_year'; year: number }
  | { kind: 'range'; from: string; to: string };

/** The first and last business date of a P&L period. */
export function pnlPeriodRange(choice: PnlPeriodChoice): DateRange {
  switch (choice.kind) {
    case 'day':
      return { from: choice.day, to: choice.day };
    case 'month':
      return taxPeriodRows({ period: 'month', calendar: choice.calendar, year: choice.year, month: choice.month })
        .range;
    case 'fiscal_year':
      return taxPeriodRows({ period: 'fiscal_year', year: choice.year }).range;
    case 'range':
      return { from: choice.from, to: choice.to };
  }
}

/**
 * The period a P&L is compared with: the day, month or fiscal year before, or a range of the same length that
 * ends the day before.
 */
export function previousPnlPeriod(choice: PnlPeriodChoice): PnlPeriodChoice {
  switch (choice.kind) {
    case 'day':
      return { kind: 'day', day: addDays(choice.day, -1) };
    case 'month': {
      const last = choice.calendar === 'ethiopian' ? PAGUME : 12;
      return choice.month === 1
        ? { ...choice, year: choice.year - 1, month: last }
        : { ...choice, month: choice.month - 1 };
    }
    case 'fiscal_year':
      return { kind: 'fiscal_year', year: choice.year - 1 };
    case 'range': {
      const length = daysBetween(choice.from, choice.to) + 1;
      return { kind: 'range', from: addDays(choice.from, -length), to: addDays(choice.from, -1) };
    }
  }
}
