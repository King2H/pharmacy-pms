import { describe, expect, it } from 'vitest';
import { SaveStockTransferRequestSchema, StockTransferQuerySchema } from './stockTransfers.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('stock transfer contracts', () => {
  it('takes two locations and lots with whole quantities', () => {
    const parsed = SaveStockTransferRequestSchema.parse({
      fromLocationId: uuid(1),
      toLocationId: uuid(2),
      notes: '  ',
      lines: [{ lotId: uuid(3), productUnitId: uuid(4), quantity: 2 }],
    });
    expect(parsed.notes).toBeNull();
    expect(StockTransferQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
  });

  it('refuses the same location on both ends, and a lot on two lines', () => {
    const result = SaveStockTransferRequestSchema.safeParse({
      fromLocationId: uuid(1),
      toLocationId: uuid(1),
      lines: [
        { lotId: uuid(3), productUnitId: uuid(4), quantity: 1 },
        { lotId: uuid(3), productUnitId: uuid(4), quantity: 1 },
      ],
    });
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['toLocationId'], ['lines', 1, 'lotId']]);
    expect(
      SaveStockTransferRequestSchema.safeParse({
        fromLocationId: uuid(1),
        toLocationId: uuid(2),
        lines: [{ lotId: uuid(3), productUnitId: uuid(4), quantity: 0 }],
      }).success,
    ).toBe(false);
  });
});
