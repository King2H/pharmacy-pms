import { describe, expect, it } from 'vitest';
import { Money } from './money.js';
import {
  changeDue,
  discountOf,
  discountPercent,
  includedTax,
  paymentBalance,
  saleTaxRate,
  saleTotals,
  withinDiscountLimit,
} from './sale.js';

describe('saleTaxRate', () => {
  const vat = { vatRegistered: true, vatRatePercent: '15' };
  it('charges VAT on standard-rated goods of a VAT-registered pharmacy only', () => {
    expect(saleTaxRate('standard', vat)).toBe('15');
    expect(saleTaxRate('exempt', vat)).toBe('0');
    expect(saleTaxRate('zero_rated', vat)).toBe('0');
    expect(saleTaxRate('standard', { ...vat, vatRegistered: false })).toBe('0');
  });
});

describe('includedTax', () => {
  it('is the share of a tax-inclusive amount the rate stands for, to the santim', () => {
    expect(includedTax(Money.of('115'), '15').toFixed()).toBe('15.00');
    expect(includedTax(Money.of('45'), '15').toFixed()).toBe('5.87');
    expect(includedTax(Money.of('45'), '0').toFixed()).toBe('0.00');
  });
});

describe('saleTotals', () => {
  const lines = [
    { unitPrice: '45', quantity: 2, taxRate: '15' },
    { unitPrice: '4.75', quantity: 3, taxRate: '0' },
  ];

  it('adds up the lines, tax included', () => {
    const totals = saleTotals(lines, null);
    expect(totals.lines.map((l) => [l.lineTotal.toFixed(), l.taxAmount.toFixed()])).toEqual([
      ['90.00', '11.74'],
      ['14.25', '0.00'],
    ]);
    expect([totals.subtotal, totals.taxTotal, totals.rounding, totals.total].map((m) => m.toFixed())).toEqual([
      '104.25',
      '11.74',
      '0.00',
      '104.25',
    ]);
  });

  it('rounds the total to the cash increment as a separate amount', () => {
    const totals = saleTotals(lines, '1.00');
    expect([totals.rounding.toFixed(), totals.total.toFixed()]).toEqual(['-0.25', '104.00']);
    const half = saleTotals([{ unitPrice: '4.80', quantity: 1, taxRate: '0' }], '0.50');
    expect([half.rounding.toFixed(), half.total.toFixed()]).toEqual(['0.20', '5.00']);
  });
});

describe('discounts', () => {
  const lines = [
    { unitPrice: '45', quantity: 2, taxRate: '15', discount: { percent: '10' } },
    { unitPrice: '4.75', quantity: 3, taxRate: '0', discount: { amount: '1.25' } },
    { unitPrice: '30', quantity: 1, taxRate: '0' },
  ];
  const figures = (totals: ReturnType<typeof saleTotals>) =>
    totals.lines.map((l) => [l.gross, l.discount, l.saleDiscount, l.lineTotal, l.taxAmount].map((m) => m.toFixed()));

  it("takes line discounts off their lines, and keeps each line's tax on what is left", () => {
    const totals = saleTotals(lines, null);
    expect(figures(totals)).toEqual([
      ['90.00', '9.00', '0.00', '81.00', '10.57'],
      ['14.25', '1.25', '0.00', '13.00', '0.00'],
      ['30.00', '0.00', '0.00', '30.00', '0.00'],
    ]);
    expect([totals.gross, totals.discountTotal, totals.subtotal].map((m) => m.toFixed())).toEqual([
      '134.25',
      '10.25',
      '124.00',
    ]);
    expect(discountPercent(totals)).toBe('10.00');
  });

  it('spreads a sale discount over the lines in proportion to what is left of them, to the santim', () => {
    const totals = saleTotals(lines, '1.00', { amount: '10' });
    expect(totals.lines.map((l) => l.saleDiscount.toFixed())).toEqual(['6.53', '1.05', '2.42']);
    expect([totals.discountTotal, totals.subtotal, totals.total].map((m) => m.toFixed())).toEqual([
      '20.25',
      '114.00',
      '114.00',
    ]);
    const percent = saleTotals([{ unitPrice: '19.99', quantity: 1, taxRate: '0' }], null, { percent: '5' });
    expect(percent.discountTotal.toFixed()).toBe('1.00');
  });

  it('holds the largest discount on any line against a limit', () => {
    const totals = saleTotals(lines, null, { percent: '5' });
    expect(discountPercent(totals)).toBe('14.50');
    expect(withinDiscountLimit(totals, '14.50')).toBe(true);
    expect(withinDiscountLimit(totals, '14.49')).toBe(false);
    expect(withinDiscountLimit(totals, null)).toBe(true);
    expect(discountPercent(saleTotals([{ unitPrice: '0', quantity: 1, taxRate: '0' }], null))).toBe('0.00');
  });

  it('refuses a discount larger than what it comes off, and counts it as none', () => {
    const line = saleTotals([{ unitPrice: '5', quantity: 1, taxRate: '0', discount: { amount: '6' } }], null);
    expect([line.excessiveLines, line.total.toFixed()]).toEqual([[0], '5.00']);
    const sale = saleTotals([{ unitPrice: '5', quantity: 1, taxRate: '0' }], null, { amount: '5.01' });
    expect([sale.excessiveSaleDiscount, sale.total.toFixed()]).toEqual([true, '5.00']);
    const all = saleTotals([{ unitPrice: '5', quantity: 1, taxRate: '0', discount: { percent: '100' } }], null, {
      percent: '10',
    });
    expect([all.excessiveSaleDiscount, all.subtotal.toFixed(), discountOf(Money.of('5'), null).toFixed()]).toEqual([
      false,
      '0.00',
      '0.00',
    ]);
  });
});

describe('payments', () => {
  it('gives change only for enough cash', () => {
    expect(changeDue('105', '200')?.toFixed()).toBe('95.00');
    expect(changeDue('105', '105')?.toFixed()).toBe('0.00');
    expect(changeDue('105', '100')).toBeNull();
  });

  it('must add up to the total exactly', () => {
    expect(paymentBalance(Money.of('135'), ['35', '100'])).toMatchObject({ balanced: true });
    const short = paymentBalance(Money.of('135'), ['30', '100']);
    expect([short.balanced, short.paid.toFixed()]).toEqual([false, '130.00']);
    expect(paymentBalance(Money.of('135'), ['36', '100']).balanced).toBe(false);
  });
});
