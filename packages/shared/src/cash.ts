import { Money } from './money.js';

/**
 * Ethiopian birr notes and coins a cashier counts at a shift close (#86), largest first: notes of 200, 100, 50,
 * 10, 5 and 1 birr, coins of 1 birr and 50, 25, 10 and 5 santim. A 1-birr note and coin are counted together.
 * The 1-santim coin is too small to count.
 */
export const DENOMINATIONS = ['200', '100', '50', '10', '5', '1', '0.50', '0.25', '0.10', '0.05'] as const;
export type Denomination = (typeof DENOMINATIONS)[number];

/** How many of each note or coin were counted; a missing denomination is none. */
export type DenominationCount = Partial<Record<Denomination, number>>;

/** The cash a count adds up to. */
export function countedCash(count: DenominationCount): Money {
  return Money.sum(DENOMINATIONS.map((value) => Money.of(value).times(count[value] ?? 0)));
}

/** What the drawer should hold, from the shift's documents (ADR-0016): never kept as a running total. */
export interface ShiftCashFlows {
  openingFloat: string;
  cashSales: string;
  cashRefunds: string;
  payIns: string;
  payOuts: string;
  /** Cash expenses paid from the drawer (#127), less those voided while the shift was open. */
  cashExpenses: string;
  /** Cash customers paid on account at the counter (#128), less those voided while the shift was open. */
  cashReceived: string;
}

/** Expected cash = float + cash sales − cash refunds + pay-ins − pay-outs − cash expenses + customer payments. */
export function expectedCash(flows: ShiftCashFlows): Money {
  return Money.of(flows.openingFloat)
    .plus(Money.of(flows.cashSales))
    .minus(Money.of(flows.cashRefunds))
    .plus(Money.of(flows.payIns))
    .minus(Money.of(flows.payOuts))
    .minus(Money.of(flows.cashExpenses))
    .plus(Money.of(flows.cashReceived));
}

/** A variance beyond the threshold (either way) needs a note from whoever closes the shift. */
export function varianceNeedsNote(variance: Money, threshold: string): boolean {
  return variance.abs().greaterThan(Money.of(threshold));
}
