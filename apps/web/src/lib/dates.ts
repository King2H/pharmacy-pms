import {
  businessDate,
  ETHIOPIAN_MONTH_NAMES,
  ethiopianMonthLength,
  formatEthiopian,
  fromEthiopian,
  gregorianMonthLength,
  isValidEthiopianDate,
  parseIsoDate,
  toEthiopian,
  toIsoDate,
  type CalendarDate,
} from '@pms/shared';
import type { Language } from '../i18n/index.js';

export type CalendarPreference = 'ethiopian' | 'gregorian';

const GREGORIAN_LOCALE: Record<Language, string> = { am: 'am-ET', en: 'en-GB' };

/**
 * A calendar date (ISO `YYYY-MM-DD`, as the API sends dates) in the user's calendar and language. The database
 * keeps Gregorian dates; the Ethiopian calendar exists only on screen and on paper (Phase 1 §7.7).
 */
export function formatDate(iso: string, calendar: CalendarPreference, language: Language): string {
  if (calendar === 'ethiopian') return formatEthiopian(iso, language);
  return new Intl.DateTimeFormat(GREGORIAN_LOCALE[language], {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));
}

/** An instant (ISO date-time), as the business date in Addis Ababa and the time there (24-hour clock). */
export function formatDateTime(instant: string, calendar: CalendarPreference, language: Language): string {
  const at = new Date(instant);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Addis_Ababa',
  }).format(at);
  return `${formatDate(businessDate(at), calendar, language)} ${time}`;
}

/** Today's business date in Addis Ababa. */
export function today(): string {
  return businessDate(new Date());
}

/** The months to choose from in a calendar: 13 for the Ethiopian one. */
export function monthNames(calendar: CalendarPreference, language: Language): string[] {
  if (calendar === 'ethiopian') return [...ETHIOPIAN_MONTH_NAMES[language]];
  const format = new Intl.DateTimeFormat(GREGORIAN_LOCALE[language], { month: 'long', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2026, i, 1))));
}

/** An ISO date as day, month and year in the given calendar. */
export function toParts(iso: string, calendar: CalendarPreference): CalendarDate {
  return calendar === 'ethiopian' ? toEthiopian(iso) : parseIsoDate(iso);
}

/** Day, month and year in the given calendar as an ISO date; null when there is no such date. */
export function fromParts(parts: CalendarDate, calendar: CalendarPreference): string | null {
  const { year, month, day } = parts;
  if (![year, month, day].every(Number.isInteger) || year < 1 || year > 9999) return null;
  if (calendar === 'ethiopian') {
    return isValidEthiopianDate(parts) && ethiopianMonthLength(year, month) >= day ? fromEthiopian(parts) : null;
  }
  return month >= 1 && month <= 12 && day >= 1 && day <= gregorianMonthLength(year, month) ? toIsoDate(parts) : null;
}
