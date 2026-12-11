import { describe, expect, it } from 'vitest';
import { Money } from './money.js';
import { changeDue, includedTax, paymentBalance, saleTaxRate, saleTotals } from './sale.js';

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
