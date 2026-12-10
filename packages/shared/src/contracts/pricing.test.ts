import { describe, expect, it } from 'vitest';
import {
  KeepPricesRequestSchema,
  SetMarkupCapRequestSchema,
  SetPriceRequestSchema,
  SetStockLevelRequestSchema,
} from './pricing.js';

describe('pricing contracts', () => {
  it('takes a positive price with up to 2 decimals, starting at once unless dated', () => {
    expect(SetPriceRequestSchema.parse({ price: '45.50' })).toEqual({ price: '45.50', effectiveFrom: null });
    expect(SetPriceRequestSchema.parse({ price: '1', effectiveFrom: '2027-01-01' }).effectiveFrom).toBe('2027-01-01');
    for (const price of ['0', '0.00', '-1', '1.005', 'abc']) {
      expect(SetPriceRequestSchema.safeParse({ price }).success).toBe(false);
    }
    expect(SetPriceRequestSchema.safeParse({ price: '1', effectiveFrom: '2027-02-30' }).success).toBe(false);
  });

  it('takes a markup cap in percent, or null to remove it', () => {
    expect(SetMarkupCapRequestSchema.parse({ maxMarkupPercent: '33.5' }).maxMarkupPercent).toBe('33.5');
    expect(SetMarkupCapRequestSchema.parse({ maxMarkupPercent: null }).maxMarkupPercent).toBeNull();
    for (const value of ['-1', '1.234', '10000.01', 'x']) {
      expect(SetMarkupCapRequestSchema.safeParse({ maxMarkupPercent: value }).success).toBe(false);
    }
  });

  it('takes stock levels in base units, the reorder level at least the minimum', () => {
    expect(SetStockLevelRequestSchema.parse({ minStock: 10, reorderLevel: 30 })).toEqual({
      minStock: 10,
      reorderLevel: 30,
      reorderQty: null,
    });
    const low = SetStockLevelRequestSchema.safeParse({ minStock: 30, reorderLevel: 10 });
    expect(low.success).toBe(false);
    expect(low.error?.issues[0]?.path).toEqual(['reorderLevel']);
    expect(SetStockLevelRequestSchema.safeParse({ minStock: 0, reorderLevel: 0, reorderQty: 0 }).success).toBe(false);
    expect(SetStockLevelRequestSchema.safeParse({ minStock: 1.5, reorderLevel: 2 }).success).toBe(false);
  });
});

describe('keeping prices after a review', () => {
  it('takes the cost reviewed, as a lot keeps it', () => {
    expect(KeepPricesRequestSchema.safeParse({ baseUnitCost: '1.2345' }).success).toBe(true);
    expect(KeepPricesRequestSchema.safeParse({ baseUnitCost: '1.23456' }).success).toBe(false);
  });
});
