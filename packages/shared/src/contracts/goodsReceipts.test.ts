import { describe, expect, it } from 'vitest';
import { CreateGoodsReceiptRequestSchema, GoodsReceiptQuerySchema } from './goodsReceipts.js';

const supplierId = '00000000-0000-4000-8000-000000000001';
const unitId = '00000000-0000-4000-8000-00000000000a';
const locationId = '00000000-0000-4000-8000-00000000000c';
const line = (overrides: Record<string, unknown> = {}) => ({
  productUnitId: unitId,
  batchNo: ' am-2401 ',
  expiry: '03/2028',
  paidQty: 10,
  unitCost: '450',
  locationId,
  ...overrides,
});

describe('Goods receipt requests', () => {
  it('takes the VAT on the invoice in birr, not below zero', () => {
    const tax = (invoiceTaxAmount: string) =>
      CreateGoodsReceiptRequestSchema.safeParse({ supplierId, invoiceTaxAmount, lines: [] });
    expect(tax(' 675.5 ').data?.invoiceTaxAmount).toBe('675.5');
    expect(tax('-1').error?.issues[0]?.message).toBe('Not below zero');
  });

  it('reads a line as typed: batch in capitals, a month expiry, no bonus unless given', () => {
    expect(
      CreateGoodsReceiptRequestSchema.parse({ supplierId, supplierInvoiceNo: ' ', notes: '', lines: [line()] }),
    ).toEqual({
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNo: null,
      invoiceDate: null,
      invoiceTaxAmount: '0',
      notes: null,
      lines: [
        {
          purchaseOrderLineId: null,
          productUnitId: unitId,
          batchNo: 'AM-2401',
          mfgDate: null,
          expiry: { date: '2028-03-31', precision: 'month' },
          paidQty: 10,
          bonusQty: 0,
          unitCost: '450',
          locationId,
        },
      ],
    });
  });

  it('refuses an expiry that is not a date, a line with nothing in it and a negative cost', () => {
    const issues = (lines: unknown[]) =>
      CreateGoodsReceiptRequestSchema.safeParse({ supplierId, lines }).error?.issues.map((i) => i.path.join('.'));
    expect(issues([line({ expiry: '31/02/2028' })])).toEqual(['lines.0.expiry']);
    expect(issues([line({ paidQty: 0 })])).toEqual(['lines.0.paidQty']);
    expect(issues([line({ paidQty: 0, bonusQty: 3 })])).toBeUndefined();
    expect(issues([line({ unitCost: '-1' })])).toEqual(['lines.0.unitCost']);
    expect(issues([line({ batchNo: 'a b' })])).toEqual(['lines.0.batchNo']);
  });

  it('refuses the same unit, batch and location twice', () => {
    const result = CreateGoodsReceiptRequestSchema.safeParse({
      supplierId,
      lines: [line(), line({ batchNo: 'B2' }), line({ batchNo: 'AM-2401', expiry: '2028-03-31' })],
    });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['lines', 2, 'batchNo'],
        message: 'The same unit, batch and location is on another line',
      }),
    ]);
  });

  it('lists every receipt by default', () => {
    expect(GoodsReceiptQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
  });
});
