import { describe, expect, it } from 'vitest';
import {
  addDays,
  businessDate,
  DateError,
  daysBetween,
  expiryFromMonthYear,
  gregorianMonthLength,
  isGregorianLeapYear,
  isIsoDate,
  isoToJdn,
  isTimeZone,
  jdnToIso,
  parseIsoDate,
  toIsoDate,
} from './dates.js';

describe('ISO dates', () => {
  it('reads and writes YYYY-MM-DD', () => {
    expect(parseIsoDate('2027-03-31')).toEqual({ year: 2027, month: 3, day: 31 });
    expect(toIsoDate({ year: 33, month: 1, day: 5 })).toBe('0033-01-05');
  });

  it('refuses days that do not exist and other formats', () => {
    for (const bad of [
      '2026-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-01-00',
      '0000-01-01',
      '2026-1-5',
      '07/03/2026',
      '',
    ]) {
      expect(isIsoDate(bad)).toBe(false);
    }
    expect(() => parseIsoDate('2026-02-30')).toThrow(DateError);
    expect(isIsoDate('2024-02-29')).toBe(true);
  });

  it('knows Gregorian leap years and month lengths', () => {
    expect([2000, 2024].every(isGregorianLeapYear)).toBe(true);
    expect([1900, 2025, 2100].some(isGregorianLeapYear)).toBe(false);
    expect(gregorianMonthLength(2024, 2)).toBe(29);
    expect(gregorianMonthLength(2025, 2)).toBe(28);
    expect(gregorianMonthLength(2025, 4)).toBe(30);
    expect(gregorianMonthLength(2025, 12)).toBe(31);
  });
});

describe('day arithmetic', () => {
  it('uses Julian Day Numbers', () => {
    expect(isoToJdn('2000-01-01')).toBe(2_451_545);
    expect(jdnToIso(2_451_545)).toBe('2000-01-01');
  });

  it('adds days across months, years and leap days', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(() => addDays('2027-01-01', 0.5)).toThrow('whole number');
  });

  it('counts days between dates, for "expires in N days"', () => {
    expect(daysBetween('2026-12-07', '2027-03-31')).toBe(114);
    expect(daysBetween('2027-03-31', '2026-12-07')).toBe(-114);
  });
});

describe('expiryFromMonthYear', () => {
  it('gives the last day of the printed month', () => {
    expect(expiryFromMonthYear(2027, 3)).toBe('2027-03-31');
    expect(expiryFromMonthYear(2028, 2)).toBe('2028-02-29');
    expect(expiryFromMonthYear(2027, 2)).toBe('2027-02-28');
    expect(expiryFromMonthYear(2027, 11)).toBe('2027-11-30');
  });

  it('refuses months and years that do not exist', () => {
    expect(() => expiryFromMonthYear(2027, 13)).toThrow(DateError);
    expect(() => expiryFromMonthYear(2027, 0)).toThrow(DateError);
    expect(() => expiryFromMonthYear(0, 3)).toThrow(DateError);
    expect(() => expiryFromMonthYear(2027.5, 3)).toThrow(DateError);
    expect(() => expiryFromMonthYear(2027, 2.5)).toThrow(DateError);
  });
});

describe('businessDate', () => {
  it('counts the day in Addis Ababa (UTC+3) by default', () => {
    expect(businessDate(new Date('2026-12-06T20:59:59Z'))).toBe('2026-12-06');
    expect(businessDate(new Date('2026-12-06T21:00:00Z'))).toBe('2026-12-07');
  });

  it('takes another time zone', () => {
    expect(businessDate(new Date('2026-12-06T21:00:00Z'), 'UTC')).toBe('2026-12-06');
  });

  it('refuses an invalid moment', () => {
    expect(() => businessDate(new Date('not a date'))).toThrow(DateError);
  });
});

describe('isTimeZone', () => {
  it('accepts IANA zone names and UTC, and refuses abbreviations, offsets and typos', () => {
    expect(isTimeZone('Africa/Addis_Ababa')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Africa/Adis_Ababa')).toBe(false);
    expect(isTimeZone('EAT')).toBe(false);
    expect(isTimeZone('+03:00')).toBe(false);
  });
});
