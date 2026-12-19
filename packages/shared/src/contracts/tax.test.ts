import { describe, expect, it } from 'vitest';
import { ScheduleTaxRateRequestSchema, TaxSummaryQuerySchema } from './tax.js';

const approval = { username: 'abebe', pin: '1234', reason: 'New rate from the tax adviser' };
const issues = (body: Record<string, unknown>) =>
  ScheduleTaxRateRequestSchema.safeParse({ effectiveFrom: '2026-01-01', approval, ...body })
    .error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .sort();

describe('tax rate changes', () => {
  it('reads a rate, with a threshold for withholding only', () => {
    expect(
      ScheduleTaxRateRequestSchema.parse({ kind: 'vat', ratePercent: ' 15 ', effectiveFrom: '2026-01-01', approval }),
    ).toMatchObject({
      kind: 'vat',
      ratePercent: '15',
      threshold: null,
    });
    expect(issues({ kind: 'withholding', ratePercent: '3', threshold: '20000' })).toBeUndefined();
    expect(issues({ kind: 'turnover_tax', ratePercent: '0' })).toBeUndefined();
  });

  it('refuses a zero VAT or withholding rate, and a threshold where it does not belong', () => {
    expect(issues({ kind: 'vat', ratePercent: '0' })).toEqual(['ratePercent: More than zero']);
    expect(issues({ kind: 'withholding', ratePercent: '3' })).toEqual(['threshold: Give the threshold']);
    expect(issues({ kind: 'vat', ratePercent: '15', threshold: '10' })).toEqual([
      'threshold: Only withholding has a threshold',
    ]);
    expect(issues({ kind: 'withholding', ratePercent: '3', threshold: '-1' })).toEqual(['threshold: Zero or more']);
    expect(issues({ kind: 'vat', ratePercent: '100' })?.[0]).toMatch(/^ratePercent/);
  });
});

describe('tax summary query', () => {
  it('defaults to an Ethiopian month', () => {
    expect(TaxSummaryQuerySchema.parse({ year: '2017', month: '13' })).toEqual({
      period: 'month',
      calendar: 'ethiopian',
      year: 2017,
      month: 13,
    });
    expect(TaxSummaryQuerySchema.parse({ period: 'fiscal_year', year: '2017' }).month).toBeUndefined();
  });

  it('needs a month that exists in its calendar', () => {
    expect(TaxSummaryQuerySchema.safeParse({ year: 2017 }).error?.issues[0]?.path).toEqual(['month']);
    expect(TaxSummaryQuerySchema.safeParse({ calendar: 'gregorian', year: 2025 }).error?.issues).toHaveLength(1);
    expect(TaxSummaryQuerySchema.safeParse({ calendar: 'gregorian', year: 2025, month: 13 }).success).toBe(false);
    expect(TaxSummaryQuerySchema.safeParse({ calendar: 'gregorian', year: 2025, month: 12 }).success).toBe(true);
  });

  it('takes any range of up to a year, with its first and last day (#140)', () => {
    const path = (query: object) => TaxSummaryQuerySchema.safeParse(query).error?.issues.map((i) => i.path.join('.'));
    expect(TaxSummaryQuerySchema.parse({ period: 'range', from: '2025-01-01', to: '2025-12-31' })).toMatchObject({
      from: '2025-01-01',
      to: '2025-12-31',
    });
    expect(path({ period: 'range', from: '2025-01-01' })).toEqual(['to']);
    expect(path({ period: 'range', to: '2025-01-01' })).toEqual(['from']);
    expect(path({ period: 'range', from: '2025-02-01', to: '2025-01-01' })).toEqual(['to']);
    expect(path({ period: 'range', from: '2025-01-01', to: '2026-01-02' })).toEqual(['to']);
    expect(path({ period: 'fiscal_year' })).toEqual(['year']);
  });
});
