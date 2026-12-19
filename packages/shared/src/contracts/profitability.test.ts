import { describe, expect, it } from 'vitest';
import { ProfitabilityDocumentsQuerySchema, ProfitabilityQuerySchema } from './profitability.js';

describe('profitability contracts', () => {
  it('groups by product in the signed-in branch unless told otherwise', () => {
    expect(ProfitabilityQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      scope: 'branch',
      groupBy: 'product',
    });
  });

  it('refuses a period that runs backwards or an unknown grouping', () => {
    expect(ProfitabilityQuerySchema.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(false);
    expect(
      ProfitabilityQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-01', groupBy: 'seller' }).success,
    ).toBe(false);
  });

  it('pages the documents of a row', () => {
    expect(
      ProfitabilityDocumentsQuerySchema.parse({
        from: '2026-12-01',
        to: '2026-12-01',
        groupBy: 'day',
        key: '2026-12-01',
      }),
    ).toMatchObject({ page: 1, pageSize: 50 });
  });
});
