import { describe, expect, it } from 'vitest';
import { ProfitAndLossDocumentsQuerySchema, ProfitAndLossQuerySchema } from './profitAndLoss.js';

describe('Profit and loss contracts', () => {
  it('takes a period of the signed-in branch by default, up to two years and a day', () => {
    expect(ProfitAndLossQuerySchema.parse({ from: '2026-07-08', to: '2027-07-07' })).toEqual({
      from: '2026-07-08',
      to: '2027-07-07',
      scope: 'branch',
    });
    expect(ProfitAndLossQuerySchema.safeParse({ from: '2026-01-01', to: '2027-12-31', scope: 'all' }).success).toBe(
      true,
    );
    const tooLong = ProfitAndLossQuerySchema.safeParse({ from: '2026-01-01', to: '2028-01-03' });
    expect(tooLong.error?.issues[0]).toMatchObject({ path: ['to'], message: 'A period is at most 732 days' });
    const backwards = ProfitAndLossQuerySchema.safeParse({ from: '2026-05-02', to: '2026-05-01' });
    expect(backwards.error?.issues[0]).toMatchObject({ path: ['to'] });
  });

  it('opens one line, a page at a time', () => {
    expect(
      ProfitAndLossDocumentsQuerySchema.parse({ from: '2026-05-01', to: '2026-05-31', line: 'expired_disposed' }),
    ).toEqual({
      from: '2026-05-01',
      to: '2026-05-31',
      scope: 'branch',
      line: 'expired_disposed',
      page: 1,
      pageSize: 50,
    });
    expect(
      ProfitAndLossDocumentsQuerySchema.safeParse({ from: '2026-05-01', to: '2026-05-31', line: 'profit' }).success,
    ).toBe(false);
  });
});
