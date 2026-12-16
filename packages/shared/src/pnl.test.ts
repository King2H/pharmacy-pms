import { describe, expect, it } from 'vitest';
import { pnlPeriodRange, previousPnlPeriod } from './pnl.js';

describe('P&L periods', () => {
  it('gives the dates of a day, a month of either calendar, a fiscal year and a range', () => {
    expect(pnlPeriodRange({ kind: 'day', day: '2026-12-16' })).toEqual({ from: '2026-12-16', to: '2026-12-16' });
    expect(pnlPeriodRange({ kind: 'month', calendar: 'gregorian', year: 2026, month: 2 })).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    // Tahsas 2019 begins on 10 December 2026.
    expect(pnlPeriodRange({ kind: 'month', calendar: 'ethiopian', year: 2019, month: 4 })).toEqual({
      from: '2026-12-10',
      to: '2027-01-08',
    });
    expect(pnlPeriodRange({ kind: 'fiscal_year', year: 2019 })).toEqual({ from: '2026-07-08', to: '2027-07-07' });
    expect(pnlPeriodRange({ kind: 'range', from: '2026-12-01', to: '2026-12-16' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-16',
    });
  });

  it('compares with the period before', () => {
    expect(previousPnlPeriod({ kind: 'day', day: '2026-12-01' })).toEqual({ kind: 'day', day: '2026-11-30' });
    expect(previousPnlPeriod({ kind: 'month', calendar: 'gregorian', year: 2026, month: 1 })).toEqual({
      kind: 'month',
      calendar: 'gregorian',
      year: 2025,
      month: 12,
    });
    expect(previousPnlPeriod({ kind: 'month', calendar: 'ethiopian', year: 2019, month: 1 })).toMatchObject({
      year: 2018,
      month: 13,
    });
    expect(previousPnlPeriod({ kind: 'month', calendar: 'ethiopian', year: 2019, month: 4 })).toMatchObject({
      year: 2019,
      month: 3,
    });
    expect(previousPnlPeriod({ kind: 'fiscal_year', year: 2019 })).toEqual({ kind: 'fiscal_year', year: 2018 });
    expect(previousPnlPeriod({ kind: 'range', from: '2026-12-10', to: '2026-12-16' })).toEqual({
      kind: 'range',
      from: '2026-12-03',
      to: '2026-12-09',
    });
  });
});
