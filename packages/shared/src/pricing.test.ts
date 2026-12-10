import { describe, expect, it } from 'vitest';
import { Money } from './money.js';
import {
  checkMarkup,
  costChangePercent,
  markupPercent,
  maxPriceWithin,
  priceReviewReasons,
  pricePerBaseUnit,
} from './pricing.js';

describe('markup', () => {
  it('is over cost, in percent with 2 decimals', () => {
    expect(markupPercent(Money.of('125'), Money.of('100'))).toBe('25.00');
    expect(markupPercent(Money.of('10'), Money.of('3'))).toBe('233.33');
    expect(markupPercent(Money.of('90'), Money.of('100'))).toBe('-10.00');
    expect(markupPercent(Money.of('10'), Money.zero)).toBeNull();
  });

  it('gives the highest price within a cap, never above it', () => {
    expect(maxPriceWithin(Money.of('100'), '25').toFixed(2)).toBe('125.00');
    // 3.3333 × 1.15 = 3.8333: 3.83, not 3.84
    expect(maxPriceWithin(Money.of('3.3333'), '15').toFixed(2)).toBe('3.83');
    // 0.0435 × 1.5 = 0.06525, rounded half up to 0.07: one cent less
    expect(maxPriceWithin(Money.of('0.0435'), '50').toFixed(2)).toBe('0.06');
  });

  it('checks a unit price against the cap, with the cost of all its base units', () => {
    const check = (price: string, capPercent: string | null, baseUnitCost: string | null, factor = 10) =>
      checkMarkup({
        price: Money.of(price),
        factor,
        capPercent,
        baseUnitCost: baseUnitCost === null ? null : Money.of(baseUnitCost),
      });
    expect(check('50', null, '4')).toEqual({ status: 'no_cap' });
    expect(check('50', '25', null)).toEqual({ status: 'no_cost', capPercent: '25' });
    expect(check('50', '25', '0')).toEqual({ status: 'no_cost', capPercent: '25' });
    expect(check('50', '25', '4')).toEqual({
      status: 'within_cap',
      capPercent: '25',
      markupPercent: '25.00',
      maxPrice: '50.00',
    });
    expect(check('50.01', '25', '4')).toMatchObject({ status: 'above_cap', markupPercent: '25.03' });
  });

  it('gives the price of one base unit in a pack', () => {
    expect(pricePerBaseUnit(Money.of('45'), 10).toFixed(4)).toBe('4.5000');
    expect(pricePerBaseUnit(Money.of('100'), 3).toFixed(4)).toBe('33.3333');
  });
});

describe('cost change', () => {
  it('is the change from the earlier cost, in percent', () => {
    expect(costChangePercent(Money.of('2.00'), Money.of('2.50'))).toBe('25.00');
    expect(costChangePercent(Money.of('3.00'), Money.of('2.00'))).toBe('-33.33');
  });

  it('is unknown without an earlier cost, or after free goods', () => {
    expect(costChangePercent(null, Money.of('2.00'))).toBeNull();
    expect(costChangePercent(Money.zero, Money.of('2.00'))).toBeNull();
  });
});

describe('price review', () => {
  const review = (input: Partial<Parameters<typeof priceReviewReasons>[0]>) =>
    priceReviewReasons({
      baseUnitCost: Money.of('1.00'),
      previousBaseUnitCost: Money.of('1.00'),
      thresholdPercent: 5,
      capPercent: null,
      units: [{ factor: 10, price: Money.of('15.00') }],
      ...input,
    });

  it('finds nothing when the prices still fit the cost', () => {
    expect(review({})).toEqual([]);
    expect(review({ previousBaseUnitCost: null })).toEqual([]);
  });

  it('flags a cost that moved by the threshold or more, either way', () => {
    expect(review({ previousBaseUnitCost: Money.of('0.96') })).toEqual([]);
    expect(review({ previousBaseUnitCost: Money.of('0.95') })).toEqual(['cost_changed']);
    expect(review({ previousBaseUnitCost: Money.of('1.10') })).toEqual(['cost_changed']);
  });

  it('flags a unit that sells below its cost, above the cap, or has no price', () => {
    expect(review({ baseUnitCost: Money.of('1.60'), previousBaseUnitCost: null })).toEqual(['below_cost']);
    expect(review({ capPercent: '25' })).toEqual(['above_cap']);
    expect(
      review({
        units: [
          { factor: 10, price: Money.of('12.00') },
          { factor: 1, price: null },
        ],
      }),
    ).toEqual(['no_price']);
  });
});
