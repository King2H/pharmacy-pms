import { describe, expect, it } from 'vitest';
import { netSalesOf, salesReach } from './salesReport.policy.js';

describe('sales report policy', () => {
  it('lets report and finance readers see every seller, where they asked', () => {
    expect(salesReach({ userId: 'u', permissions: ['reports.all'] }, 'all')).toEqual({
      sellerId: null,
      scope: 'all',
      ownSalesOnly: false,
    });
    expect(salesReach({ userId: 'u', permissions: ['finance.manage'] }, 'branch').sellerId).toBeNull();
  });

  it('keeps a seller to their own sales in their branch', () => {
    expect(salesReach({ userId: 'u', permissions: ['pos.sell'] }, 'all')).toEqual({
      sellerId: 'u',
      scope: 'branch',
      ownSalesOnly: true,
    });
  });

  it('adds rounding to sales less returns', () => {
    expect(netSalesOf({ sales: '105.00', returns: '45.00', rounding: '-0.25' })).toBe('59.75');
  });
});
