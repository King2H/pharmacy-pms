import { describe, expect, it } from 'vitest';
import { assertCanTransfer, releasesFromQuarantine, transferLineProblem } from './transfer.policy.js';

const lot = { productId: 'p', expiryDate: '2030-12-31', batchStatus: 'ok' as const, available: 250 };
const unit = { productId: 'p', factor: 100, unitActive: true };

describe('transfer policy', () => {
  it('lets only a draft change', () => {
    expect(() => assertCanTransfer('edit', 'draft')).not.toThrow();
    expect(() => assertCanTransfer('post', 'posted')).toThrow('A posted stock transfer cannot be posted');
    expect(() => assertCanTransfer('cancel', 'cancelled')).toThrow('cannot be cancelled');
  });

  it('calls a move out of quarantine a release', () => {
    expect(releasesFromQuarantine('quarantine', 'store')).toBe(true);
    expect(releasesFromQuarantine('quarantine', 'sellable')).toBe(true);
    expect(releasesFromQuarantine('quarantine', 'quarantine')).toBe(false);
    expect(releasesFromQuarantine('store', 'quarantine')).toBe(false);
  });

  it('finds what is wrong with a line', () => {
    const today = '2026-12-10';
    const problem = (
      line: Parameters<typeof transferLineProblem>[0],
      to: 'sellable' | 'store' | 'quarantine' = 'sellable',
    ) => transferLineProblem(line, to, today)?.field ?? null;
    expect(problem({ lot, unit, quantity: 2 })).toBeNull();
    expect(problem({ unit, quantity: 1 })).toBe('lotId');
    expect(problem({ lot, quantity: 1 })).toBe('productUnitId');
    expect(problem({ lot, unit: { ...unit, unitActive: false }, quantity: 1 })).toBe('productUnitId');
    expect(problem({ lot, unit: { ...unit, productId: 'q' }, quantity: 1 })).toBe('productUnitId');
    expect(problem({ lot: { ...lot, batchStatus: 'blocked' }, unit, quantity: 1 })).toBe('lotId');
    expect(problem({ lot: { ...lot, batchStatus: 'blocked' }, unit, quantity: 1 }, 'store')).toBe('lotId');
    expect(problem({ lot: { ...lot, batchStatus: 'recalled' }, unit, quantity: 1 }, 'quarantine')).toBeNull();
    expect(problem({ lot: { ...lot, expiryDate: '2026-12-09' }, unit, quantity: 1 })).toBe('lotId');
    // Good through its expiry day.
    expect(problem({ lot: { ...lot, expiryDate: today }, unit, quantity: 1 })).toBeNull();
    expect(problem({ lot, unit, quantity: 3 })).toBe('quantity');
  });
});
