import { Money } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import { lotsToReturn, returnRounding, returnShare } from './return.policy.js';

describe('returnShare', () => {
  const line = { lineTotal: '10.00', taxAmount: '1.30', quantity: 3 };
  const fixed = ({ amount, taxAmount }: { amount: Money; taxAmount: Money }) => [amount.toFixed(), taxAmount.toFixed()];

  it('gives back the share of what the line was sold for and its tax', () => {
    expect(fixed(returnShare(line, 0, 3))).toEqual(['10.00', '1.30']);
    expect(fixed(returnShare(line, 0, 1))).toEqual(['3.33', '0.43']);
  });

  it('adds up to the line exactly, however the line comes back', () => {
    const parts = [returnShare(line, 0, 1), returnShare(line, 1, 1), returnShare(line, 2, 1)];
    expect(parts.map(fixed)).toEqual([
      ['3.33', '0.43'],
      ['3.34', '0.44'],
      ['3.33', '0.43'],
    ]);
    expect(Money.sum(parts.map((part) => part.amount)).toFixed()).toBe('10.00');
    expect(Money.sum(parts.map((part) => part.taxAmount)).toFixed()).toBe('1.30');
  });
});

describe('lotsToReturn', () => {
  const lots = [
    { id: 'a', quantity: 4, returned: 3 },
    { id: 'b', quantity: 10, returned: 0 },
  ];

  it('takes each lot up to what it gave less what came back of it, in order', () => {
    expect(lotsToReturn(lots, 5)?.map(({ lot, quantity }) => [lot.id, quantity])).toEqual([
      ['a', 1],
      ['b', 4],
    ]);
    expect(lotsToReturn([{ id: 'a', quantity: 2, returned: 2 }, lots[1]!], 3)).toEqual([{ lot: lots[1], quantity: 3 }]);
  });

  it('cannot return more than was sold', () => {
    expect(lotsToReturn(lots, 12)).toBeNull();
  });
});

describe('returnRounding', () => {
  it("gives the sale's rounding back only with the return that completes it", () => {
    expect(returnRounding(Money.of('9.60'), '0.40', false).toFixed()).toBe('0.00');
    expect(returnRounding(Money.of('9.60'), '0.40', true).toFixed()).toBe('0.40');
    expect(returnRounding(Money.of('9.70'), '-0.20', true).toFixed()).toBe('-0.20');
  });

  it('never makes a refund negative', () => {
    expect(returnRounding(Money.of('0.10'), '-0.30', true).toFixed()).toBe('0.00');
  });
});
