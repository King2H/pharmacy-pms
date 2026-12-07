/**
 * Gregorian calendar dates as the database stores them: 'YYYY-MM-DD' strings with no time and no time zone
 * (ADR-0008). Expiry dates and business dates are dates, not instants, so they are never turned into a
 * JavaScript `Date`, whose time zone would shift the day.
 */

/** The time zone business dates are counted in, unless a branch says otherwise. */
export const DEFAULT_TIME_ZONE = 'Africa/Addis_Ababa';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export class DateError extends Error {
  override name = 'DateError';
}

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function gregorianMonthLength(year: number, month: number): number {
  if (month === 2) return isGregorianLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Reads 'YYYY-MM-DD' and checks the day exists (no 2026-02-30). */
export function parseIsoDate(iso: string): CalendarDate {
  const match = ISO_DATE.exec(iso);
  if (match) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= gregorianMonthLength(year, month)) {
      return { year, month, day };
    }
  }
  throw new DateError(`Not a calendar date (YYYY-MM-DD): "${iso}"`);
}

export function isIsoDate(value: string): boolean {
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

export function toIsoDate({ year, month, day }: CalendarDate): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Julian Day Number of a Gregorian date (Fliegel and Van Flandern). Days count the same in both calendars. */
export function isoToJdn(iso: string): number {
  const { year, month, day } = parseIsoDate(iso);
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

export function jdnToIso(jdn: number): string {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  return toIsoDate({
    year: 100 * b + d - 4800 + Math.floor(m / 10),
    month: m + 3 - 12 * Math.floor(m / 10),
    day: e - Math.floor((153 * m + 2) / 5) + 1,
  });
}

export function addDays(iso: string, days: number): string {
  if (!Number.isInteger(days)) throw new DateError(`Days must be a whole number: ${days}`);
  return jdnToIso(isoToJdn(iso) + days);
}

/** Days from `from` to `to`: positive when `to` is later. "Expires in N days" is daysBetween(today, expiry). */
export function daysBetween(from: string, to: string): number {
  return isoToJdn(to) - isoToJdn(from);
}

/**
 * The expiry date of a pack printed with month and year only ("EXP 03/2027"): the last day of that month
 * (Phase 1 G3).
 */
export function expiryFromMonthYear(year: number, month: number): string {
  if (!Number.isInteger(year) || year < 1 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new DateError(`Not a month and year: ${month}/${year}`);
  }
  return toIsoDate({ year, month, day: gregorianMonthLength(year, month) });
}

/** Whether `name` is a time zone this runtime knows ("Africa/Addis_Ababa"). */
export function isTimeZone(name: string): boolean {
  if (!name.includes('/') && name !== 'UTC') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date of an instant in a time zone: the business date of a sale made at that moment. */
export function businessDate(instant: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (Number.isNaN(instant.getTime())) throw new DateError('Not a valid moment in time');
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    instant,
  );
}
