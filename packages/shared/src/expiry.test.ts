import { describe, expect, it } from 'vitest';
import { formatExpiry, parseExpiry } from './expiry.js';

describe('parseExpiry', () => {
  it('reads a day as typed, ISO or day first', () => {
    expect(parseExpiry(' 2027-03-15 ')).toEqual({ date: '2027-03-15', precision: 'day' });
    expect(parseExpiry('15/03/2027')).toEqual({ date: '2027-03-15', precision: 'day' });
    expect(parseExpiry('5-3-2027')).toEqual({ date: '2027-03-05', precision: 'day' });
    expect(parseExpiry('15.03.2027')).toEqual({ date: '2027-03-15', precision: 'day' });
  });

  it('reads a month and year as the last day of that month', () => {
    expect(parseExpiry('2027-02')).toEqual({ date: '2027-02-28', precision: 'month' });
    expect(parseExpiry('02/2028')).toEqual({ date: '2028-02-29', precision: 'month' });
    expect(parseExpiry('3/27')).toEqual({ date: '2027-03-31', precision: 'month' });
    expect(parseExpiry('12.2030')).toEqual({ date: '2030-12-31', precision: 'month' });
  });

  it('refuses what is not a date', () => {
    for (const text of ['', 'soon', '2027-02-30', '31/02/2027', '13/2027', '00/2027', '2027-13', '01/1899', '2027']) {
      expect(parseExpiry(text), text).toBeNull();
    }
  });
});

describe('formatExpiry', () => {
  it('says a day as the date and a month as MM/YYYY', () => {
    expect(formatExpiry({ date: '2027-03-15', precision: 'day' })).toBe('2027-03-15');
    expect(formatExpiry({ date: '2027-03-31', precision: 'month' })).toBe('03/2027');
  });
});
