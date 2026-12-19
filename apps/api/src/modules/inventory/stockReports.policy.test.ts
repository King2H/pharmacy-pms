import { describe, expect, it } from 'vitest';
import { slowStock, withRunningBalance } from './stockReports.policy.js';
import type { MovementRow } from './stockReports.repository.js';
import type { ValuedLot } from './valuation.policy.js';

const location = { id: 'loc', nameEn: 'Shelf', nameAm: 'መደርደሪያ', kind: 'sellable' as const };
const move = (id: string, quantity: number): MovementRow => ({
  id,
  businessDate: '2026-01-01',
  at: '2026-01-01T08:00:00.000+03:00',
  movementType: quantity > 0 ? 'receipt' : 'sale',
  docType: 'GRN',
  docId: id,
  branchCode: 'MAIN',
  location,
  lot: { id: 'lot', batchNo: 'B1', expiryDate: '2027-01-31', expiryPrecision: 'month' },
  quantity,
  unitCost: '2.5',
});

const lot = (product: string, lotId: string, quantity: number, cost: string, expiryDate: string): ValuedLot => ({
  product: { id: product, internalCode: product.toUpperCase(), brandName: product },
  category: { id: 'cat', code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' },
  location,
  lot: {
    id: lotId,
    batchId: lotId,
    batchNo: lotId,
    expiryDate,
    expiryPrecision: 'day',
    source: 'receipt',
    unitCost: cost,
  },
  quantity,
});

describe('movement history (#137)', () => {
  it('counts the balance on from the opening, in and out apart', () => {
    const rows = withRunningBalance(10, [move('a', 5), move('b', -12)], true);
    expect(rows.map((r) => [r.quantityIn, r.quantityOut, r.balance, r.value])).toEqual([
      [5, 0, 15, '12.5000'],
      [0, 12, 3, '-30.0000'],
    ]);
  });

  it('hides costs without costs.view', () => {
    expect(withRunningBalance(0, [move('a', 5)], false)[0]).toMatchObject({ unitCost: null, value: null });
  });
});

describe('slow-moving stock (#137)', () => {
  const rules = { to: '2026-03-31', periodDays: 90, days: 60, salesShare: 25, withCost: true };

  it('lists stock without a sale for N days, from when it came in if it never sold', () => {
    const report = slowStock(
      [lot('dusty', 'd1', 30, '4', '2026-06-30'), lot('dusty', 'd2', 10, '5', '2026-05-31')],
      [{ productId: 'dusty', sold: 0, lastSaleDate: null, firstInDate: '2026-01-01' }],
      rules,
    );
    expect(report.rows).toEqual([
      expect.objectContaining({
        reasons: ['no_sale', 'low_sales'],
        quantity: 40,
        value: '170.0000',
        lastSaleDate: null,
        daysWithoutSale: 89,
        soldInPeriod: 0,
        daysOfCover: null,
        nearestExpiry: { date: '2026-05-31', precision: 'day' },
      }),
    ]);
    expect(report.totals).toEqual({ products: 1, quantity: 40, value: '170.0000' });
  });

  it('lists stock that sold less than the share of what is held, nearest expiry first', () => {
    const report = slowStock(
      [
        lot('old', 'o1', 9, '5', '2027-12-31'),
        lot('fast', 'f1', 37, '2', '2026-12-31'),
        lot('soon', 's1', 4, '1', '2026-04-30'),
      ],
      [
        { productId: 'old', sold: 1, lastSaleDate: '2026-03-31', firstInDate: '2026-01-01' },
        { productId: 'fast', sold: 23, lastSaleDate: '2026-03-31', firstInDate: '2026-01-01' },
        { productId: 'soon', sold: 0, lastSaleDate: '2026-03-30', firstInDate: '2026-01-01' },
      ],
      rules,
    );
    expect(report.rows.map((r) => [r.product.id, r.reasons, r.daysOfCover])).toEqual([
      ['soon', ['low_sales'], null],
      ['old', ['low_sales'], 810],
    ]);
  });

  it('leaves the share out when the setting is off, and the value without costs.view', () => {
    const lots = [lot('old', 'o1', 9, '5', '2027-12-31')];
    const sales = [{ productId: 'old', sold: 1, lastSaleDate: '2026-03-31', firstInDate: '2026-01-01' }];
    expect(slowStock(lots, sales, { ...rules, salesShare: null }).rows).toEqual([]);
    const hidden = slowStock(lots, [], { ...rules, withCost: false });
    expect(hidden.rows[0]).toMatchObject({ value: null, daysWithoutSale: 0, reasons: ['low_sales'] });
    expect(hidden.totals.value).toBeNull();
  });
});
