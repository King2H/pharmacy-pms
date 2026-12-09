import { Money } from './money.js';

/**
 * Selling-price rules (#40, FR-PRD-5, R11). Pure, so the API enforces them and the web shows them as the price
 * is typed.
 *
 * Markup is over cost: (price − cost) ÷ cost. A unit's cost is the cost of one base unit (a lot's unit cost)
 * times the unit's factor, so a box of 100 is compared with the cost of 100 tablets.
 */

export type MarkupCheck =
  /** No cap applies to the product's category. */
  | { status: 'no_cap' }
  /** A cap applies, but no cost is known yet (nothing received): checked once stock arrives. */
  | { status: 'no_cost'; capPercent: string }
  | { status: 'within_cap' | 'above_cap'; capPercent: string; markupPercent: string; maxPrice: string };

const CENT = Money.of('0.01');

/** The markup of a price over a cost, in percent with 2 decimals; null when the cost is zero (free goods). */
export function markupPercent(price: Money, cost: Money): string | null {
  if (!cost.isPositive()) return null;
  return price.minus(cost).times(100).dividedBy(cost.toFixed(4)).toFixed(2);
}

/** The highest price, in whole cents, whose markup over `cost` stays within `capPercent`. */
export function maxPriceWithin(cost: Money, capPercent: string): Money {
  const limit = cost.plus(cost.percent(capPercent));
  const rounded = limit.round();
  return rounded.greaterThan(limit) ? rounded.minus(CENT) : rounded;
}

/**
 * Checks a unit's price against its category's cap. `baseUnitCost` is the latest cost of one base unit, or
 * null when none is known; `factor` is the unit's number of base units.
 */
export function checkMarkup(input: {
  price: Money;
  factor: number;
  baseUnitCost: Money | null;
  capPercent: string | null;
}): MarkupCheck {
  const { price, factor, baseUnitCost, capPercent } = input;
  if (capPercent === null) return { status: 'no_cap' };
  if (baseUnitCost === null || !baseUnitCost.isPositive()) return { status: 'no_cost', capPercent };
  const cost = baseUnitCost.times(factor);
  const maxPrice = maxPriceWithin(cost, capPercent);
  return {
    status: price.greaterThan(cost.plus(cost.percent(capPercent))) ? 'above_cap' : 'within_cap',
    capPercent,
    markupPercent: markupPercent(price, cost) as string,
    maxPrice: maxPrice.toFixed(2),
  };
}

/**
 * The price of one base unit when bought in this unit, to compare packs with singles: a strip of 10 at 45.00
 * is 4.50 a tablet. Rounded to 4 decimals, like a unit cost.
 */
export function pricePerBaseUnit(price: Money, factor: number): Money {
  return price.dividedBy(factor);
}
