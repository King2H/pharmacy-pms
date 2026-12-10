import { describe, expect, it } from 'vitest';
import { isSellable, mayLeave, mayMoveTo, stockRestriction } from './stock.policy.js';

const today = '2026-12-10';
const lot = (overrides: Partial<{ expiryDate: string; batchStatus: 'ok' | 'blocked' | 'recalled' }> = {}) => ({
  expiryDate: '2030-12-31',
  batchStatus: 'ok' as const,
  ...overrides,
});
const at = (kind: 'sellable' | 'store' | 'quarantine', state = lot()) => ({ ...state, location: { kind } });

describe('the stock exit rule', () => {
  it('says why stock is held back: the batch, the expiry, then the location', () => {
    expect(stockRestriction(at('sellable'), today)).toBeNull();
    expect(stockRestriction(at('store', lot({ batchStatus: 'recalled', expiryDate: '2020-01-31' })), today)).toBe(
      'recalled',
    );
    expect(stockRestriction(at('quarantine', lot({ batchStatus: 'blocked' })), today)).toBe('blocked');
    expect(stockRestriction(at('store', lot({ expiryDate: '2026-12-09' })), today)).toBe('expired');
    expect(stockRestriction(at('store', lot({ expiryDate: today })), today)).toBeNull();
    expect(stockRestriction(at('quarantine'), today)).toBe('quarantined');
  });

  it('lets held-back stock leave only by a return to the supplier or a disposal', () => {
    for (const held of [at('quarantine'), at('sellable', lot({ batchStatus: 'recalled' }))]) {
      expect(mayLeave(held, 'sale', today)).toBe(false);
      expect(mayLeave(held, 'adjustment', today)).toBe(false);
      expect(mayLeave(held, 'supplier_return', today)).toBe(true);
      expect(mayLeave(held, 'disposal', today)).toBe(true);
    }
    expect(mayLeave(at('sellable'), 'sale', today)).toBe(true);
  });

  it('moves held-back lots only into quarantine, and sells only good stock on the shelves', () => {
    expect(mayMoveTo(lot({ batchStatus: 'blocked' }), 'store', today)).toBe(false);
    expect(mayMoveTo(lot({ batchStatus: 'blocked' }), 'quarantine', today)).toBe(true);
    expect(mayMoveTo(lot(), 'sellable', today)).toBe(true);
    expect(isSellable(at('sellable'), today)).toBe(true);
    expect(isSellable(at('store'), today)).toBe(false);
    expect(isSellable(at('sellable', lot({ batchStatus: 'blocked' })), today)).toBe(false);
  });
});
