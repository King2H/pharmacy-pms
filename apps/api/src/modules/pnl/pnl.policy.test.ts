import { describe, expect, it } from 'vitest';
import { profitAndLoss, type PnlFigures } from './pnl.policy.js';

const figures = (overrides: Partial<PnlFigures> = {}): PnlFigures => ({
  revenue: {
    sales: '1150.00',
    salesVat: '150.00',
    discounts: '20.00',
    salesRounding: '0.25',
    returns: '115.00',
    returnsVat: '15.00',
    returnsRounding: '0.00',
  },
  costOfSales: '600.00',
  stockLosses: [
    { line: 'expired_disposed', amount: '30.00' },
    { line: 'damage', amount: '10.00' },
  ],
  expenses: [{ category: { id: 'c1', code: 'RENT', nameEn: 'Rent', nameAm: 'ኪራይ' }, amount: '200.00' }],
  purchaseVat: '12.50',
  ...overrides,
});

describe('profitAndLoss', () => {
  it('takes VAT out of net sales, and the costs, losses and expenses out of that', () => {
    const pnl = profitAndLoss(figures());
    expect(pnl.revenue).toEqual({
      sales: '1150.00',
      discounts: '20.00',
      returns: '115.00',
      rounding: '0.25',
      netSales: '1035.25',
      outputVat: '135.00',
      netSalesExVat: '900.25',
    });
    expect(pnl).toMatchObject({
      costsShown: true,
      costOfSales: '600.00',
      grossProfit: '300.25',
      grossMarginPercent: '33.4',
      // In the order of the lines, whatever order they came in.
      stockLosses: {
        lines: [
          { line: 'damage', amount: '10.00' },
          { line: 'expired_disposed', amount: '30.00' },
        ],
        total: '40.00',
      },
      expenses: { purchaseVat: '12.50', total: '212.50' },
      netProfit: '47.75',
    });
  });

  it('gives no margin without sales, and no cost lines without costs.view', () => {
    const empty = {
      sales: '0.00',
      salesVat: '0.00',
      discounts: '0.00',
      salesRounding: '0.00',
      returns: '0.00',
      returnsVat: '0.00',
      returnsRounding: '0.00',
    };
    expect(profitAndLoss(figures({ revenue: empty, costOfSales: '0.00', stockLosses: [] }))).toMatchObject({
      grossProfit: '0.00',
      grossMarginPercent: null,
      stockLosses: { lines: [], total: '0.00' },
      netProfit: '-212.50',
    });
    expect(profitAndLoss(figures({ costOfSales: null, stockLosses: null }))).toMatchObject({
      costsShown: false,
      costOfSales: null,
      grossProfit: null,
      grossMarginPercent: null,
      stockLosses: null,
      netProfit: null,
      expenses: { total: '212.50' },
    });
  });
});
