import { describe, expect, it } from 'vitest';
import { marginPercent, profitTotals } from './profitability.policy.js';

describe('profitability policy', () => {
  it('gives the margin to one decimal, and none on no sales', () => {
    expect(marginPercent('60.00', '34.00')).toBe('56.7');
    expect(marginPercent('10.00', '-2.50')).toBe('-25.0');
    expect(marginPercent('0.00', '0.00')).toBeNull();
  });

  it('adds rounding to net sales and so to gross profit', () => {
    expect(profitTotals({ netSales: '60.00', costOfSales: '26.00', rounding: '-0.25' })).toEqual({
      netSales: '59.75',
      costOfSales: '26.00',
      grossProfit: '33.75',
      marginPercent: '56.5',
      rounding: '-0.25',
    });
  });
});
