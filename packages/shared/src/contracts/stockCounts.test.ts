import { describe, expect, it } from 'vitest';
import {
  CreateStockCountRequestSchema,
  RecordStockCountRequestSchema,
  StockCountLineQuerySchema,
  StockCountQuerySchema,
  StockCountReasonRequestSchema,
} from './stockCounts.js';

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('stock count contracts', () => {
  it('counts everything by default: a full count', () => {
    expect(CreateStockCountRequestSchema.parse({})).toEqual({
      locationId: null,
      categoryId: null,
      productIds: [],
      note: null,
    });
    expect(CreateStockCountRequestSchema.parse({ note: ' ' }).note).toBeNull();
    expect(CreateStockCountRequestSchema.parse({ locationId: id(1), note: ' shelf A ' })).toMatchObject({
      locationId: id(1),
      note: 'shelf A',
    });
  });

  it('takes a category or products, not both, each product once', () => {
    const both = CreateStockCountRequestSchema.safeParse({ categoryId: id(1), productIds: [id(2)] });
    expect(both.error?.issues[0]?.path).toEqual(['productIds']);
    expect(CreateStockCountRequestSchema.safeParse({ productIds: [id(2), id(2)] }).success).toBe(false);
  });

  it('records each lot and location once, as whole numbers from zero', () => {
    const line = { lotId: id(1), locationId: id(2), productUnitId: id(3), quantity: 0 };
    expect(RecordStockCountRequestSchema.parse({ lines: [line] }).lines).toEqual([line]);
    const twice = RecordStockCountRequestSchema.safeParse({ lines: [line, { ...line, quantity: 4 }] });
    expect(twice.error?.issues[0]?.path).toEqual(['lines', 1, 'lotId']);
    expect(RecordStockCountRequestSchema.safeParse({ lines: [{ ...line, quantity: -1 }] }).success).toBe(false);
    expect(RecordStockCountRequestSchema.safeParse({ lines: [] }).success).toBe(false);
  });

  it('reads the queries with their defaults', () => {
    expect(StockCountQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
    expect(StockCountLineQuerySchema.parse({ show: 'uncounted' })).toEqual({
      show: 'uncounted',
      page: 1,
      pageSize: 100,
    });
    expect(StockCountReasonRequestSchema.safeParse({ reason: ' ' }).success).toBe(false);
  });
});
