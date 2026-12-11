import { describe, expect, it } from 'vitest';
import { enteredWindow, monthsFrom, suggestedActions, thresholdFor, total } from './expiry.policy.js';

const THRESHOLDS = [180, 90, 30];
const ok = { batchStatus: 'ok' as const, branches: 1 };

describe('near-expiry thresholds', () => {
  it('puts a lot in the shortest threshold it is within', () => {
    expect(thresholdFor(0, THRESHOLDS)).toBe(30);
    expect(thresholdFor(30, THRESHOLDS)).toBe(30);
    expect(thresholdFor(31, THRESHOLDS)).toBe(90);
    expect(thresholdFor(180, THRESHOLDS)).toBe(180);
    expect(thresholdFor(181, THRESHOLDS)).toBeNull();
    expect(thresholdFor(-1, THRESHOLDS)).toBeNull();
  });

  it('suggests a return when it is close, a transfer or promotion in between, promotion when far', () => {
    expect(suggestedActions(10, THRESHOLDS, ok)).toEqual(['return']);
    expect(suggestedActions(60, THRESHOLDS, ok)).toEqual(['promote']);
    expect(suggestedActions(60, THRESHOLDS, { ...ok, branches: 2 })).toEqual(['transfer', 'promote']);
    expect(suggestedActions(150, THRESHOLDS, ok)).toEqual(['promote']);
    expect(suggestedActions(200, THRESHOLDS, ok)).toEqual([]);
    expect(suggestedActions(-3, THRESHOLDS, ok)).toEqual([]);
    expect(suggestedActions(20, [60], ok)).toEqual(['return', 'promote']);
    expect(suggestedActions(80, [180, 90], ok)).toEqual(['return']);
  });

  it('suggests nothing for a blocked or recalled batch: that is a quarantine decision', () => {
    expect(suggestedActions(10, THRESHOLDS, { ...ok, batchStatus: 'blocked' })).toEqual([]);
    expect(suggestedActions(10, THRESHOLDS, { ...ok, batchStatus: 'recalled' })).toEqual([]);
  });
});

describe('expiry totals and calendar', () => {
  it('adds lots, units and worth, and hides the worth without costs.view', () => {
    const lines = [
      { quantity: 10, value: '12.5' },
      { quantity: 3, value: '0.1250' },
    ];
    expect(total(lines, true)).toEqual({ lots: 2, quantity: 13, value: '12.63' });
    expect(total(lines, false)).toEqual({ lots: 2, quantity: 13, value: null });
    expect(total([], true)).toEqual({ lots: 0, quantity: 0, value: '0.00' });
  });

  it('lists months from this one, across years', () => {
    expect(monthsFrom('2026-11-30', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('knows which lots came within the window since the last run', () => {
    expect(enteredWindow('2027-01-10', { from: null, to: '2027-01-10' })).toBe(true);
    expect(enteredWindow('2027-01-10', { from: '2027-01-09', to: '2027-01-12' })).toBe(true);
    expect(enteredWindow('2027-01-09', { from: '2027-01-09', to: '2027-01-12' })).toBe(false);
    expect(enteredWindow('2027-01-13', { from: '2027-01-09', to: '2027-01-12' })).toBe(false);
  });
});
