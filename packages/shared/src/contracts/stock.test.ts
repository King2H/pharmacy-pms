import { describe, expect, it } from 'vitest';
import {
  BATCH_NO_PATTERN,
  OPENING_STOCK_COLUMNS,
  OpeningStockRequestSchema,
  openingStockRowsFromTable,
  StockOnHandSchema,
} from './stock.js';
import { StockValuationQuerySchema } from './stockValuation.js';

describe('opening stock contract', () => {
  it('reads a sheet by its headers, and says which required columns are missing', () => {
    const table = openingStockRowsFromTable([
      ['Product code', 'Quantity', 'Batch no', 'Colour'],
      ['P00001', '3', 'AM2301', 'red'],
    ]);
    expect(table.rows).toEqual([{ row: 2, product_code: 'P00001', quantity: '3', batch_no: 'AM2301' }]);
    expect(table.unknownColumns).toEqual(['Colour']);
    expect(table.missingColumns).toEqual(['expiry', 'unit_cost']);
  });

  it('takes the columns of the template and trims the file name and notes', () => {
    expect(OPENING_STOCK_COLUMNS[0]).toBe('product_code');
    const request = OpeningStockRequestSchema.parse({ fileName: ' count.xlsx ', notes: ' go-live ', rows: [{}] });
    expect(request).toEqual({ fileName: 'count.xlsx', notes: 'go-live', rows: [{}] });
    expect(OpeningStockRequestSchema.safeParse({ rows: [] }).success).toBe(false);
  });

  it('accepts batch numbers as printed, in capitals', () => {
    for (const batch of ['AM2301', 'B-12/24', '7.1_A']) expect(BATCH_NO_PATTERN.test(batch), batch).toBe(true);
    for (const batch of ['', 'am2301', '-12', 'A B']) expect(BATCH_NO_PATTERN.test(batch), batch).toBe(false);
  });

  it('describes stock on hand without costs for those who may not see them', () => {
    const lot = {
      lotId: '01900000-0000-7000-8000-000000000001',
      batchNo: 'AM2301',
      expiryDate: '2030-12-31',
      expiryPrecision: 'month',
      batchStatus: 'ok',
      location: { id: '01900000-0000-7000-8000-000000000002', nameEn: 'Dispensary', nameAm: 'መሸጫ', kind: 'sellable' },
      quantity: 300,
      unitCost: null,
      source: 'opening',
      receivedAt: '2026-12-10T09:00:00+03:00',
    };
    const stock = { productId: '01900000-0000-7000-8000-000000000003', onHand: 300, sellable: 300, lots: [lot] };
    expect(StockOnHandSchema.parse(stock)).toEqual(stock);
  });
});

describe('stock valuation contract', () => {
  it('values by product now unless told otherwise, and takes only known groupings', () => {
    expect(StockValuationQuerySchema.parse({})).toEqual({ groupBy: 'product' });
    expect(StockValuationQuerySchema.parse({ asOf: '2026-12-01', groupBy: 'lot' })).toEqual({
      asOf: '2026-12-01',
      groupBy: 'lot',
    });
    expect(StockValuationQuerySchema.safeParse({ groupBy: 'supplier' }).success).toBe(false);
    expect(StockValuationQuerySchema.safeParse({ asOf: '1/12/2026' }).success).toBe(false);
  });
});
