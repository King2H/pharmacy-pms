import { describe, expect, it } from 'vitest';
import { DateError } from './dates.js';
import { Money } from './money.js';
import {
  earliestChange,
  isTaxPeriodStart,
  regimesOver,
  ruleOn,
  ruleStatus,
  taxPeriodRows,
  turnoverTaxOn,
  type TaxRegime,
} from './tax.js';

const rates = [
  { effectiveFrom: '2025-01-01', ratePercent: '2' },
  { effectiveFrom: '2000-01-01', ratePercent: '1' },
  { effectiveFrom: '2025-03-01', ratePercent: '3' },
];

describe('dated rules', () => {
  it('finds the rule in force on a day, in any order', () => {
    expect(ruleOn(rates, '1999-12-31')).toBeUndefined();
    expect(ruleOn(rates, '2000-01-01')?.ratePercent).toBe('1');
    expect(ruleOn(rates, '2024-12-31')?.ratePercent).toBe('1');
    expect(ruleOn(rates, '2025-01-01')?.ratePercent).toBe('2');
    expect(ruleOn(rates, '2025-06-01')?.ratePercent).toBe('3');
  });

  it('says whether a rule is superseded, in force or scheduled', () => {
    expect(rates.map((rate) => ruleStatus(rate, rates, '2025-02-01'))).toEqual(['in_force', 'superseded', 'scheduled']);
  });

  it('starts a change tomorrow at the earliest, and a regime on the first day of a month', () => {
    expect(earliestChange('2025-12-31')).toBe('2026-01-01');
    expect(isTaxPeriodStart('2025-01-01')).toBe(true);
    // Meskerem 1, 2018 E.C.
    expect(isTaxPeriodStart('2025-09-11')).toBe(true);
    expect(isTaxPeriodStart('2025-01-02')).toBe(false);
  });
});

describe('tax summary periods', () => {
  it('has the days of a Gregorian month', () => {
    const { range, rows } = taxPeriodRows({ period: 'month', calendar: 'gregorian', year: 2024, month: 2 });
    expect(range).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(rows).toHaveLength(29);
    expect(rows[28]).toEqual({ from: '2024-02-29', to: '2024-02-29' });
  });

  it('has the days of an Ethiopian month, Pagume included', () => {
    expect(taxPeriodRows({ period: 'month', calendar: 'ethiopian', year: 2017, month: 1 }).range).toEqual({
      from: '2024-09-11',
      to: '2024-10-10',
    });
    expect(taxPeriodRows({ period: 'month', calendar: 'ethiopian', year: 2017, month: 13 }).rows).toHaveLength(5);
  });

  it('refuses a month that does not exist', () => {
    expect(() => taxPeriodRows({ period: 'month', calendar: 'gregorian', year: 2024, month: 13 })).toThrow(DateError);
    expect(() => taxPeriodRows({ period: 'month', calendar: 'ethiopian', year: 2017, month: 0 })).toThrow(DateError);
  });

  it('has the Ethiopian months of a fiscal year, from Hamle 1', () => {
    const { range, rows } = taxPeriodRows({ period: 'fiscal_year', year: 2017 });
    expect(range).toEqual({ from: '2024-07-08', to: '2025-07-07' });
    expect(rows).toHaveLength(13);
    expect(rows[0]).toEqual({ from: '2024-07-08', to: '2024-08-06' });
    expect(rows[1]).toEqual({ from: '2024-08-07', to: '2024-09-05' });
    expect(rows[2]).toEqual({ from: '2024-09-06', to: '2024-09-10' });
    expect(rows[12]?.to).toBe('2025-07-07');
  });

  it('has the days of a range of up to two months, and the Ethiopian months of a longer one (#140)', () => {
    const short = taxPeriodRows({ period: 'range', from: '2025-01-30', to: '2025-02-02' });
    expect(short.range).toEqual({ from: '2025-01-30', to: '2025-02-02' });
    expect(short.rows.map((row) => row.from)).toEqual(['2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02']);
    expect(taxPeriodRows({ period: 'range', from: '2025-01-01', to: '2025-03-03' }).rows).toHaveLength(62);
    const long = taxPeriodRows({ period: 'range', from: '2024-07-20', to: '2024-10-01' });
    expect(long.rows).toEqual([
      { from: '2024-07-20', to: '2024-08-06' },
      { from: '2024-08-07', to: '2024-09-05' },
      { from: '2024-09-06', to: '2024-09-10' },
      { from: '2024-09-11', to: '2024-10-01' },
    ]);
    expect(() => taxPeriodRows({ period: 'range', from: '2025-02-01', to: '2025-01-31' })).toThrow(DateError);
  });
});

describe('regimes over a period', () => {
  const regimes: { effectiveFrom: string; regime: TaxRegime }[] = [
    { effectiveFrom: '2000-01-01', regime: 'turnover_tax' },
    { effectiveFrom: '2025-03-01', regime: 'vat' },
    { effectiveFrom: '2025-03-20', regime: 'vat' },
    { effectiveFrom: '2025-05-01', regime: 'presumptive' },
  ];

  it('splits a period where the regime changes, joining repeats', () => {
    expect(regimesOver(regimes, { from: '2025-02-01', to: '2025-05-31' })).toEqual([
      { regime: 'turnover_tax', from: '2025-02-01', to: '2025-02-28' },
      { regime: 'vat', from: '2025-03-01', to: '2025-04-30' },
      { regime: 'presumptive', from: '2025-05-01', to: '2025-05-31' },
    ]);
    expect(regimesOver(regimes, { from: '2025-03-05', to: '2025-03-10' })).toEqual([
      { regime: 'vat', from: '2025-03-05', to: '2025-03-10' },
    ]);
  });

  it('leaves out days before any regime', () => {
    expect(regimesOver(regimes.slice(1), { from: '2025-02-01', to: '2025-03-31' })).toEqual([
      { regime: 'vat', from: '2025-03-01', to: '2025-03-31' },
    ]);
  });

  it('charges turnover tax only on days that regime is in force, at that day’s rate', () => {
    const net = Money.of('1000');
    expect(turnoverTaxOn('2025-02-10', net, regimes, rates).toString()).toBe('20.00');
    expect(turnoverTaxOn('2025-03-10', net, regimes, rates).isZero()).toBe(true);
    expect(turnoverTaxOn('2025-02-10', net, regimes, []).isZero()).toBe(true);
    expect(turnoverTaxOn('1999-02-10', net, regimes, rates).isZero()).toBe(true);
  });
});
