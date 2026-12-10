import { describe, expect, it } from 'vitest';
import { withholdingApplies, withholdingOn } from './payables.js';

const rule = { ratePercent: '3', threshold: '20000' };

describe('withholding', () => {
  it('applies from the threshold, before VAT', () => {
    expect(withholdingApplies({ subtotal: '19999.99', amount: '22999.99' }, rule)).toBe(false);
    expect(withholdingApplies({ subtotal: '20000', amount: '23000' }, rule)).toBe(true);
  });

  it('withholds the rate on the VAT-free share of what is settled, to 2 places', () => {
    const invoice = { subtotal: '20000.00', amount: '23000.00' };
    expect(withholdingOn('23000', invoice, rule).toFixed(2)).toBe('600.00');
    expect(withholdingOn('1000', invoice, rule).toFixed(2)).toBe('26.09'); // 3% of 869.5652
    expect(withholdingOn('1000', { subtotal: '900', amount: '900' }, rule).toFixed(2)).toBe('0.00');
    expect(withholdingOn('1', { subtotal: '0', amount: '0' }, { ratePercent: '3', threshold: '0' }).isZero()).toBe(
      true,
    );
  });
});
