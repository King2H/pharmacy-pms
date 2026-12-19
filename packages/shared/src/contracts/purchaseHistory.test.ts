import { describe, expect, it } from 'vitest';
import { PurchaseHistoryQuerySchema, PurchaseSummaryQuerySchema } from './purchaseHistory.js';

describe('purchase history query', () => {
  it('pages by default and takes a period', () => {
    expect(PurchaseHistoryQuerySchema.parse({})).toEqual({ page: 1, pageSize: 50 });
    expect(PurchaseHistoryQuerySchema.parse({ from: '2026-01-01', to: '2026-01-01', page: '2' })).toMatchObject({
      page: 2,
    });
  });

  it('refuses a period that ends before it starts, or a date in another form', () => {
    const ended = PurchaseHistoryQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-31' });
    expect(ended.success).toBe(false);
    expect(ended.error?.issues[0]?.path).toEqual(['to']);
    expect(PurchaseHistoryQuerySchema.safeParse({ from: '01/02/2026' }).success).toBe(false);
  });
});

describe('purchases summary query', () => {
  it('groups by supplier unless asked for products', () => {
    expect(PurchaseSummaryQuerySchema.parse({ from: '2026-01-01', to: '2026-01-31' })).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      by: 'supplier',
    });
    expect(PurchaseSummaryQuerySchema.parse({ from: '2026-01-01', to: '2026-01-01', by: 'product' }).by).toBe(
      'product',
    );
  });

  it('needs a period that runs forward, grouped in a known way', () => {
    expect(PurchaseSummaryQuerySchema.safeParse({ from: '2026-01-01' }).success).toBe(false);
    expect(PurchaseSummaryQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-31' }).success).toBe(false);
    expect(PurchaseSummaryQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-31', by: 'batch' }).success).toBe(
      false,
    );
  });
});
