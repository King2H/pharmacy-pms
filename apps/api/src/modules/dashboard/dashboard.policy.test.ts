import { describe, expect, it } from 'vitest';
import { daySales, lotsOf } from './dashboard.policy.js';

describe('daySales', () => {
  it('gives the average sale to the cent, and none without sales', () => {
    expect(daySales('2026-12-19', { netSales: '100.00', saleCount: 3 })).toEqual({
      date: '2026-12-19',
      netSales: '100.00',
      saleCount: 3,
      average: '33.33',
    });
    expect(daySales('2026-12-19', { netSales: '0.00', saleCount: 0 }).average).toBeNull();
  });
});

describe('lotsOf', () => {
  it('adds up lots and their value, or no value without costs', () => {
    expect(
      lotsOf([
        { lots: 2, value: '10.50' },
        { lots: 1, value: '4.50' },
      ]),
    ).toEqual({ lots: 3, value: '15.00' });
    expect(lotsOf([{ lots: 2, value: null }])).toEqual({ lots: 2, value: null });
    expect(lotsOf([])).toEqual({ lots: 0, value: '0.00' });
  });
});
