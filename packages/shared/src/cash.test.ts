import { describe, expect, it } from 'vitest';
import { countedCash, DENOMINATIONS, expectedCash, varianceNeedsNote } from './cash.js';
import { Money } from './money.js';

describe('cash', () => {
  it('lists the notes and coins largest first', () => {
    const values = DENOMINATIONS.map((value) => Number(value));
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });

  it('adds up a count, none for a missing denomination', () => {
    expect(countedCash({ '200': 3, '10': 4, '0.50': 3, '0.05': 1 }).toFixed()).toBe('641.55');
    expect(countedCash({}).toFixed()).toBe('0.00');
  });

  it('derives the expected cash from the flows', () => {
    expect(
      expectedCash({
        openingFloat: '500',
        cashSales: '1200.50',
        cashRefunds: '100',
        payIns: '50',
        payOuts: '200',
        cashExpenses: '150.25',
        cashReceived: '400',
      }).toFixed(),
    ).toBe('1700.25');
  });

  it('needs a note only beyond the threshold, short or over', () => {
    expect(varianceNeedsNote(Money.of('0'), '0')).toBe(false);
    expect(varianceNeedsNote(Money.of('-0.05'), '0')).toBe(true);
    expect(varianceNeedsNote(Money.of('50'), '50')).toBe(false);
    expect(varianceNeedsNote(Money.of('50.01'), '50')).toBe(true);
  });
});
