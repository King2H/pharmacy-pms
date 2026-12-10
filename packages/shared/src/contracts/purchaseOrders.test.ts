import { describe, expect, it } from 'vitest';
import { CreatePurchaseOrderRequestSchema, PurchaseOrderQuerySchema } from './purchaseOrders.js';

const supplierId = '00000000-0000-4000-8000-000000000001';
const unitA = '00000000-0000-4000-8000-00000000000a';
const unitB = '00000000-0000-4000-8000-00000000000b';

describe('Purchase order requests', () => {
  it('needs only a supplier; empty notes are none and costs are optional', () => {
    expect(
      CreatePurchaseOrderRequestSchema.parse({
        supplierId,
        notes: '  ',
        lines: [{ productUnitId: unitA, quantity: 2 }],
      }),
    ).toEqual({
      supplierId,
      expectedDate: null,
      notes: null,
      lines: [{ productUnitId: unitA, quantity: 2, estUnitCost: null }],
    });
  });

  it('takes an expected cost in birr, never below zero', () => {
    const line = (estUnitCost: string) => ({ supplierId, lines: [{ productUnitId: unitA, quantity: 1, estUnitCost }] });
    expect(CreatePurchaseOrderRequestSchema.parse(line(' 12.5 ')).lines[0]?.estUnitCost).toBe('12.5');
    expect(CreatePurchaseOrderRequestSchema.safeParse(line('-1')).success).toBe(false);
    expect(CreatePurchaseOrderRequestSchema.safeParse(line('1.23456')).success).toBe(false);
  });

  it('refuses the same unit twice and points at the repeat', () => {
    const result = CreatePurchaseOrderRequestSchema.safeParse({
      supplierId,
      lines: [
        { productUnitId: unitA, quantity: 1 },
        { productUnitId: unitB, quantity: 1 },
        { productUnitId: unitA, quantity: 3 },
      ],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['lines', 2, 'productUnitId'], message: 'Already on the order' }),
    ]);
  });

  it('lists open orders by default', () => {
    expect(PurchaseOrderQuerySchema.parse({})).toEqual({ status: 'open', page: 1, pageSize: 50 });
  });
});
