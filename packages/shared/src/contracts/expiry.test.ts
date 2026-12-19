import { describe, expect, it } from 'vitest';
import { ExpiryReportQuerySchema } from './expiry.js';

const issues = (query: Record<string, string>) =>
  ExpiryReportQuerySchema.safeParse(query).error?.issues.map((issue) => [issue.path.join('.'), issue.message]);

describe('near-expiry query', () => {
  it('takes the thresholds, a month, or a period with its first and last day (#140)', () => {
    expect(ExpiryReportQuerySchema.parse({})).toEqual({});
    expect(ExpiryReportQuerySchema.parse({ month: '2027-01' })).toEqual({ month: '2027-01' });
    expect(ExpiryReportQuerySchema.parse({ from: '2026-12-10', to: '2027-01-08' })).toEqual({
      from: '2026-12-10',
      to: '2027-01-08',
    });
  });

  it('refuses half a period, one that ends before it starts, and a month with a period', () => {
    expect(issues({ from: '2026-12-10' })).toEqual([['to', 'Give the first and last day']]);
    expect(issues({ to: '2026-12-10' })).toEqual([['from', 'Give the first and last day']]);
    expect(issues({ from: '2027-01-08', to: '2026-12-10' })).toEqual([['to', 'The period ends before it starts']]);
    expect(issues({ month: '2027-01', from: '2026-12-10', to: '2027-01-08' })).toEqual([
      ['month', 'A month or a period, not both'],
    ]);
  });
});
