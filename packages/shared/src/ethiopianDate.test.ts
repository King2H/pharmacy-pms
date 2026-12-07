import { describe, expect, it } from 'vitest';
import { addDays, DateError } from './dates.js';
import {
  ETHIOPIAN_MONTH_NAMES,
  ethiopianFiscalYear,
  ethiopianFiscalYearRange,
  ethiopianMonthLength,
  formatEthiopian,
  fromEthiopian,
  isEthiopianLeapYear,
  isValidEthiopianDate,
  toEthiopian,
  type EthiopianDate,
} from './ethiopianDate.js';

/** Known dates: public holidays and calendar landmarks, Ethiopian ↔ Gregorian. */
const REFERENCE: [string, EthiopianDate, string][] = [
  ['Ethiopian Millennium (New Year 2000)', { year: 2000, month: 1, day: 1 }, '2007-09-12'],
  ['Pagume 6 before the Millennium (1999 is a leap year)', { year: 1999, month: 13, day: 6 }, '2007-09-11'],
  ['Pagume 6, 2015 (leap year)', { year: 2015, month: 13, day: 6 }, '2023-09-11'],
  ['New Year 2016, the day after Pagume 6 (12 September)', { year: 2016, month: 1, day: 1 }, '2023-09-12'],
  ['Pagume 5, 2016: last day of a common year', { year: 2016, month: 13, day: 5 }, '2024-09-10'],
  ['New Year 2017 (11 September)', { year: 2017, month: 1, day: 1 }, '2024-09-11'],
  ['Christmas (Genna), Tahsas 29', { year: 2017, month: 4, day: 29 }, '2025-01-07'],
  ['Epiphany (Timket), Tir 11', { year: 2017, month: 5, day: 11 }, '2025-01-19'],
  ['Victory of Adwa, Yekatit 23', { year: 2017, month: 6, day: 23 }, '2025-03-02'],
  ['Fiscal year 2017 starts, Hamle 1, 2016', { year: 2016, month: 11, day: 1 }, '2024-07-08'],
  ['Fiscal year 2017 ends, Sene 30, 2017', { year: 2017, month: 10, day: 30 }, '2025-07-07'],
  ['New Year 2019', { year: 2019, month: 1, day: 1 }, '2026-09-11'],
  ['Pagume 6, 2019 (leap year)', { year: 2019, month: 13, day: 6 }, '2027-09-11'],
  ['New Year 2020, 12 September', { year: 2020, month: 1, day: 1 }, '2027-09-12'],
  ['Gregorian leap day', { year: 2016, month: 6, day: 21 }, '2024-02-29'],
];

describe('reference dates', () => {
  it.each(REFERENCE)('%s', (_label, ethiopian, gregorian) => {
    expect(toEthiopian(gregorian)).toEqual(ethiopian);
    expect(fromEthiopian(ethiopian)).toBe(gregorian);
  });
});

describe('every day from 1900 to 2100', () => {
  it('converts both ways and advances one Ethiopian day per Gregorian day', () => {
    let iso = '1900-01-01';
    let previous = toEthiopian(iso);
    let days = 0;
    while (iso <= '2100-12-31') {
      const ethiopian = toEthiopian(iso);
      expect(isValidEthiopianDate(ethiopian)).toBe(true);
      if (fromEthiopian(ethiopian) !== iso) expect(fromEthiopian(ethiopian)).toBe(iso);
      if (days > 0) {
        const nextDay = previous.day + 1 <= ethiopianMonthLength(previous.year, previous.month);
        const expected = nextDay
          ? { ...previous, day: previous.day + 1 }
          : previous.month < 13
            ? { year: previous.year, month: previous.month + 1, day: 1 }
            : { year: previous.year + 1, month: 1, day: 1 };
        if (JSON.stringify(ethiopian) !== JSON.stringify(expected)) expect(ethiopian).toEqual(expected);
      }
      previous = ethiopian;
      iso = addDays(iso, 1);
      days += 1;
    }
    expect(days).toBe(73_414);
  });
});

describe('leap years and month lengths', () => {
  it('makes a year a leap year when the next year is divisible by 4, with no century rule', () => {
    expect([2011, 2015, 2019, 2091, 2099].every(isEthiopianLeapYear)).toBe(true);
    expect([2012, 2016, 2017, 2018, 2100].some(isEthiopianLeapYear)).toBe(false);
  });

  it('gives Pagume 5 or 6 days and every other month 30', () => {
    expect(ethiopianMonthLength(2019, 13)).toBe(6);
    expect(ethiopianMonthLength(2018, 13)).toBe(5);
    expect(ethiopianMonthLength(2018, 1)).toBe(30);
  });

  it('refuses dates that do not exist', () => {
    expect(isValidEthiopianDate({ year: 2018, month: 13, day: 6 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 14, day: 1 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 1, day: 31 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 0, day: 1 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 1, day: 0 })).toBe(false);
    expect(isValidEthiopianDate({ year: 0, month: 1, day: 1 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018.5, month: 1, day: 1 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 1.5, day: 1 })).toBe(false);
    expect(isValidEthiopianDate({ year: 2018, month: 1, day: 1.5 })).toBe(false);
    expect(() => fromEthiopian({ year: 2018, month: 13, day: 6 })).toThrow(DateError);
  });

  it('refuses Gregorian input that is not a date', () => {
    expect(() => toEthiopian('2025-02-29')).toThrow(DateError);
  });
});

describe('formatEthiopian', () => {
  it('writes the date in Amharic and English', () => {
    expect(formatEthiopian('2026-12-07', 'am')).toBe('ኅዳር 28 ቀን 2019 ዓ.ም.');
    expect(formatEthiopian('2026-12-07', 'en')).toBe('Hidar 28, 2019 E.C.');
    expect(formatEthiopian({ year: 2015, month: 13, day: 6 }, 'am')).toBe('ጳጉሜ 6 ቀን 2015 ዓ.ም.');
  });

  it('has 13 month names in each language', () => {
    expect(ETHIOPIAN_MONTH_NAMES.am).toHaveLength(13);
    expect(ETHIOPIAN_MONTH_NAMES.en).toHaveLength(13);
  });

  it('refuses dates that do not exist', () => {
    expect(() => formatEthiopian({ year: 2018, month: 13, day: 6 }, 'en')).toThrow(DateError);
  });
});

describe('Ethiopian fiscal year', () => {
  it('runs from Hamle 1 to Sene 30 and is named by the year it ends in', () => {
    expect(ethiopianFiscalYearRange(2017)).toEqual({ year: 2017, start: '2024-07-08', end: '2025-07-07' });
  });

  it('finds the fiscal year of a date, on both sides of the boundary', () => {
    expect(ethiopianFiscalYear('2025-07-07').year).toBe(2017);
    expect(ethiopianFiscalYear('2025-07-08').year).toBe(2018);
    expect(ethiopianFiscalYear('2026-12-07')).toEqual({ year: 2019, start: '2026-07-08', end: '2027-07-07' });
  });

  it('starts on 8 July from 1990 E.C. until Gregorian 2100, which has no leap day, then on 9 July', () => {
    for (let year = 1990; year <= 2092; year += 1) {
      expect(ethiopianFiscalYearRange(year).start.slice(5)).toBe('07-08');
    }
    expect(ethiopianFiscalYearRange(2093).start).toBe('2100-07-09');
  });

  it('refuses a year that is not a whole number of at least 2', () => {
    expect(() => ethiopianFiscalYearRange(1)).toThrow(DateError);
    expect(() => ethiopianFiscalYearRange(2017.5)).toThrow(DateError);
  });
});
