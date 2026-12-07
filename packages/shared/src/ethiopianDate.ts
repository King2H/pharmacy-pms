/**
 * The Ethiopian calendar (ADR-0008, Phase 1 R14). Dates are stored in Gregorian; this module converts for
 * display and entry, and gives Ethiopian fiscal years for reports.
 *
 * The year has 12 months of 30 days and a 13th month, Pagume, of 5 days, or 6 in a leap year. A year is
 * a leap year when (year + 1) is divisible by 4, with no century exception. Conversion goes through the
 * Julian Day Number; the epoch is that of the Amete Mihret era.
 */
import { DateError, isoToJdn, jdnToIso, type CalendarDate } from './dates.js';

export type EthiopianDate = CalendarDate;

/** Julian Day Number of the day before Meskerem 1, year 1, minus 365 (Amete Mihret era). */
const EPOCH = 1_723_856;

export const PAGUME = 13;
/** Hamle, the month the Ethiopian fiscal year starts in. */
const HAMLE = 11;

export const ETHIOPIAN_MONTH_NAMES = {
  am: ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'],
  en: [
    'Meskerem',
    'Tikimt',
    'Hidar',
    'Tahsas',
    'Tir',
    'Yekatit',
    'Megabit',
    'Miyazya',
    'Ginbot',
    'Sene',
    'Hamle',
    'Nehase',
    'Pagume',
  ],
} as const;

export function isEthiopianLeapYear(year: number): boolean {
  return year % 4 === 3;
}

export function ethiopianMonthLength(year: number, month: number): number {
  if (month !== PAGUME) return 30;
  return isEthiopianLeapYear(year) ? 6 : 5;
}

export function isValidEthiopianDate({ year, month, day }: EthiopianDate): boolean {
  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    year >= 1 &&
    month >= 1 &&
    month <= PAGUME &&
    day >= 1 &&
    day <= ethiopianMonthLength(year, month)
  );
}

function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

function mod(a: number, b: number): number {
  return a - b * floorDiv(a, b);
}

/** The Ethiopian date of a Gregorian 'YYYY-MM-DD'. */
export function toEthiopian(iso: string): EthiopianDate {
  const days = isoToJdn(iso) - EPOCH;
  const r = mod(days, 1461);
  const n = mod(r, 365) + 365 * floorDiv(r, 1460);
  return {
    year: 4 * floorDiv(days, 1461) + floorDiv(r, 365) - floorDiv(r, 1460),
    month: floorDiv(n, 30) + 1,
    day: mod(n, 30) + 1,
  };
}

/** The Gregorian 'YYYY-MM-DD' of an Ethiopian date; throws if the date does not exist (Pagume 6 of a common year). */
export function fromEthiopian(date: EthiopianDate): string {
  if (!isValidEthiopianDate(date)) {
    throw new DateError(`Not an Ethiopian calendar date: ${date.day}/${date.month}/${date.year}`);
  }
  const { year, month, day } = date;
  return jdnToIso(EPOCH + 365 + 365 * (year - 1) + floorDiv(year, 4) + 30 * month + day - 31);
}

/** "ኅዳር 28 ቀን 2019 ዓ.ም." (am) or "Hidar 28, 2019 E.C." (en). Takes an Ethiopian date or a Gregorian ISO date. */
export function formatEthiopian(date: EthiopianDate | string, locale: 'am' | 'en'): string {
  const { year, month, day } = typeof date === 'string' ? toEthiopian(date) : date;
  if (!isValidEthiopianDate({ year, month, day })) {
    throw new DateError(`Not an Ethiopian calendar date: ${day}/${month}/${year}`);
  }
  const name = ETHIOPIAN_MONTH_NAMES[locale][month - 1];
  return locale === 'am' ? `${name} ${day} ቀን ${year} ዓ.ም.` : `${name} ${day}, ${year} E.C.`;
}

export interface FiscalYear {
  /** The Ethiopian year the fiscal year ends in: EFY 2017 runs from Hamle 1, 2016 to Sene 30, 2017. */
  year: number;
  /** First day, Gregorian 'YYYY-MM-DD'. */
  start: string;
  /** Last day, Gregorian 'YYYY-MM-DD'. */
  end: string;
}

/** The dates of Ethiopian fiscal year `year` (EFY), for report periods. */
export function ethiopianFiscalYearRange(year: number): FiscalYear {
  if (!Number.isInteger(year) || year < 2) throw new DateError(`Not an Ethiopian fiscal year: ${year}`);
  return {
    year,
    start: fromEthiopian({ year: year - 1, month: HAMLE, day: 1 }),
    end: fromEthiopian({ year, month: HAMLE - 1, day: 30 }),
  };
}

/** The Ethiopian fiscal year a Gregorian date falls in. */
export function ethiopianFiscalYear(iso: string): FiscalYear {
  const { year, month } = toEthiopian(iso);
  return ethiopianFiscalYearRange(month >= HAMLE ? year + 1 : year);
}
