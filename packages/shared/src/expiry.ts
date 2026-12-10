import { expiryFromMonthYear, isIsoDate, toIsoDate } from './dates.js';

/**
 * Expiry dates as packs print them (ADR-0004 §9, Phase 1 G3). A day-precise expiry is that day; a month and year
 * ("EXP 03/2027") is the last day of that month, and the precision says which it was. Dates are Gregorian, as on
 * the pack.
 */

export const EXPIRY_PRECISIONS = ['day', 'month'] as const;
export type ExpiryPrecision = (typeof EXPIRY_PRECISIONS)[number];

export interface Expiry {
  /** ISO date: the day, or the last day of the month. */
  date: string;
  precision: ExpiryPrecision;
}

const fullYear = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));

/**
 * Reads an expiry as typed: `2027-03-15`, `15/03/2027` (also with `-` or `.`), or a month and year: `2027-03`,
 * `03/2027`, `03/27`. Null when it is not a date.
 */
export function parseExpiry(text: string): Expiry | null {
  const value = text.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) return isIsoDate(value) ? { date: value, precision: 'day' } : null;
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (match) {
    const date = toIsoDate({ year: Number(match[3]), month: Number(match[2]), day: Number(match[1]) });
    return isIsoDate(date) ? { date, precision: 'day' } : null;
  }
  const yearFirst = /^(\d{4})-(\d{1,2})$/.exec(value);
  const monthFirst = /^(\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value);
  const [year, month] = yearFirst
    ? [Number(yearFirst[1]), Number(yearFirst[2])]
    : monthFirst
      ? [fullYear(monthFirst[2] as string), Number(monthFirst[1])]
      : [NaN, NaN];
  if (Number.isNaN(year) || month < 1 || month > 12 || year < 1900) return null;
  return { date: expiryFromMonthYear(year, month), precision: 'month' };
}

/** As the pack says it: `2027-03-15`, or `03/2027` for a month. */
export function formatExpiry(expiry: Expiry): string {
  if (expiry.precision === 'day') return expiry.date;
  const [year, month] = expiry.date.split('-');
  return `${month}/${year}`;
}
