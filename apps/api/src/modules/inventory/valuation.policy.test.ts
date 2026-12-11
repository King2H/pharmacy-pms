import { describe, expect, it } from 'vitest';
import { groupValuation, type ValuedLot } from './valuation.policy.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const store = { id: uuid(1), nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' as const };
const medicine = { id: uuid(2), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' };
const lot = (n: number, brandName: string, quantity: number, unitCost: string): ValuedLot => ({
  product: { id: uuid(10 + (brandName === 'Amoxil' ? 0 : 1)), internalCode: 'P', brandName },
  category: medicine,
  location: store,
  lot: {
    id: uuid(n),
    batchId: uuid(n + 100),
    batchNo: `B${n}`,
    expiryDate: '2027-01-31',
    expiryPrecision: 'month',
    source: 'receipt',
    unitCost,
  },
  quantity,
});

describe('groupValuation', () => {
  it('sums lots exactly at their own cost, most valuable first and by name on a tie', () => {
    const lots = [lot(1, 'Panadol', 3, '0.3333'), lot(2, 'Amoxil', 1, '0.9999'), lot(3, 'Amoxil', 1, '0.0000')];
    const byProduct = groupValuation(lots, 'product');
    expect(byProduct.rows.map((row) => [row.product?.brandName, row.lots, row.quantity, row.value])).toEqual([
      ['Amoxil', 2, 2, '0.9999'],
      ['Panadol', 1, 3, '0.9999'],
    ]);
    expect(byProduct.total).toEqual({ lots: 3, quantity: 5, value: '1.9998' });
    expect(groupValuation([], 'category')).toEqual({ rows: [], total: { lots: 0, quantity: 0, value: '0.0000' } });
  });
});
