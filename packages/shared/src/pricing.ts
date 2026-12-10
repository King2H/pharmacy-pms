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

/** The change from an earlier cost to a later one, in percent with 2 decimals; null without an earlier cost. */
export function costChangePercent(previous: Money | null, latest: Money): string | null {
  if (previous === null || !previous.isPositive()) return null;
  return latest.minus(previous).times(100).dividedBy(previous.toFixed(4)).toFixed(2);
}

/** Why a product's prices are worth a look after a new cost (#55, Phase 1 §5.1). */
export const PRICE_REVIEW_REASONS = ['cost_changed', 'below_cost', 'above_cap', 'no_price'] as const;
export type PriceReviewReason = (typeof PRICE_REVIEW_REASONS)[number];

/**
 * The reasons to review a product's prices against its latest cost: the cost moved by at least `thresholdPercent`
 * either way since the cost before it, a sellable unit sells below its cost or above the category's cap, or has
 * no price at all. None: the prices still fit. A first cost alone is no reason (opening stock would flood the list).
 */
export function priceReviewReasons(input: {
  baseUnitCost: Money;
  previousBaseUnitCost: Money | null;
  thresholdPercent: number;
  capPercent: string | null;
  units: readonly { factor: number; price: Money | null }[];
}): PriceReviewReason[] {
  const { baseUnitCost, previousBaseUnitCost, thresholdPercent, capPercent, units } = input;
  const reasons: PriceReviewReason[] = [];
  const change = costChangePercent(previousBaseUnitCost, baseUnitCost);
  if (change !== null && !Money.of(change).abs().lessThan(Money.of(thresholdPercent))) reasons.push('cost_changed');
  const priced = units.filter((unit): unit is { factor: number; price: Money } => unit.price !== null);
  if (priced.some((unit) => unit.price.lessThan(baseUnitCost.times(unit.factor)))) reasons.push('below_cost');
  if (
    priced.some(
      (unit) =>
        checkMarkup({ price: unit.price, factor: unit.factor, baseUnitCost, capPercent }).status === 'above_cap',
    )
  ) {
    reasons.push('above_cap');
  }
  if (priced.length < units.length) reasons.push('no_price');
  return reasons;
}
