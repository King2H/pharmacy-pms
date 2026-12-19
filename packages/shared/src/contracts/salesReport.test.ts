import { describe, expect, it } from 'vitest';
import { SalesReportDocumentsQuerySchema, SalesReportQuerySchema } from './salesReport.js';

describe('sales report contracts', () => {
  it('groups by day in the signed-in branch unless told otherwise', () => {
    expect(SalesReportQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      scope: 'branch',
      groupBy: 'day',
    });
  });

  it('refuses a period that runs backwards, is too long, or an unknown grouping', () => {
    expect(SalesReportQuerySchema.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(false);
    expect(SalesReportQuerySchema.safeParse({ from: '2026-01-01', to: '2028-01-03' }).success).toBe(false);
    expect(
      SalesReportQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-01', groupBy: 'payment_method' }).success,
    ).toBe(false);
  });

  it('pages the documents of a row', () => {
    expect(
      SalesReportDocumentsQuerySchema.parse({
        from: '2026-12-01',
        to: '2026-12-01',
        groupBy: 'category',
        key: 'none',
        page: '2',
      }),
    ).toMatchObject({ key: 'none', page: 2, pageSize: 50, scope: 'branch' });
    expect(
      SalesReportDocumentsQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-01', groupBy: 'day', key: '' })
        .success,
    ).toBe(false);
  });
});
