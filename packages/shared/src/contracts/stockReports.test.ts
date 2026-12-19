import { describe, expect, it } from 'vitest';
import { SETTINGS } from '../settings.js';
import { SlowStockQuerySchema, StockMovementsQuerySchema } from './stockReports.js';

const P = '00000000-0000-7000-8000-000000000001';

describe('stock report queries (#137)', () => {
  it('reads a movement history for a product, this branch by default', () => {
    expect(StockMovementsQuerySchema.parse({ from: '2026-01-01', to: '2026-01-31', productId: P })).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      scope: 'branch',
      productId: P,
    });
    expect(StockMovementsQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-31' }).success).toBe(false);
    expect(StockMovementsQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-31', productId: P }).success).toBe(
      false,
    );
    expect(
      StockMovementsQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-31', productId: P, lotId: 'x' }).success,
    ).toBe(false);
  });

  it('takes the days without a sale from the query or the setting', () => {
    expect(SlowStockQuerySchema.parse({ from: '2026-01-01', to: '2026-03-31', days: '60' })).toMatchObject({
      days: 60,
      scope: 'branch',
    });
    expect(SlowStockQuerySchema.parse({ from: '2026-01-01', to: '2026-03-31' }).days).toBeUndefined();
    expect(SlowStockQuerySchema.safeParse({ from: '2026-01-01', to: '2026-03-31', days: '0' }).success).toBe(false);
    expect(SETTINGS['reports.slow_stock_days'].default).toBe(90);
    expect(SETTINGS['reports.slow_stock_sales_share'].schema.safeParse(null).success).toBe(true);
    expect(SETTINGS['reports.slow_stock_sales_share'].schema.safeParse(101).success).toBe(false);
  });
});
