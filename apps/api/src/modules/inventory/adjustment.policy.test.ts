import { Money } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import { adjustmentLineProblem, adjustmentValue, needsApproval } from './adjustment.policy.js';

const today = '2026-12-10';
const lot = { productId: 'p', expiryDate: '2028-01-31', batchStatus: 'ok' as const, available: 50 };
const unit = { productId: 'p', factor: 10, unitActive: true };
const store = { kind: 'store' as const };

describe('adjustment policy', () => {
  it('accepts stock in, and stock out up to what is there', () => {
    expect(adjustmentLineProblem({ lot, location: store, unit, quantity: 3 }, today)).toBeNull();
    expect(adjustmentLineProblem({ lot, location: store, unit, quantity: -5 }, today)).toBeNull();
    expect(adjustmentLineProblem({ lot, location: store, unit, quantity: -6 }, today)).toEqual({
      field: 'quantity',
      message: 'Only 50 base units of this lot are at this location',
    });
  });

  it('names the field that is wrong', () => {
    expect(adjustmentLineProblem({ lot, unit, quantity: 1 }, today)?.field).toBe('locationId');
    expect(adjustmentLineProblem({ location: store, unit, quantity: 1 }, today)?.field).toBe('lotId');
    expect(adjustmentLineProblem({ lot, location: store, quantity: 1 }, today)?.field).toBe('productUnitId');
    const inactive = { ...unit, unitActive: false };
    expect(adjustmentLineProblem({ lot, location: store, unit: inactive, quantity: 1 }, today)?.field).toBe(
      'productUnitId',
    );
    const otherProduct = { ...unit, productId: 'q' };
    expect(adjustmentLineProblem({ lot, location: store, unit: otherProduct, quantity: 1 }, today)?.field).toBe(
      'productUnitId',
    );
    expect(
      adjustmentLineProblem({ lot, location: store, unit, mfgDate: '2028-01-31', quantity: 1 }, today)?.field,
    ).toBe('mfgDate');
  });

  it('keeps held-back stock in, and puts it only into Quarantine', () => {
    const recalled = { ...lot, batchStatus: 'recalled' as const };
    expect(adjustmentLineProblem({ lot: recalled, location: store, unit, quantity: -1 }, today)?.message).toBe(
      'A recalled batch leaves only by a disposal or a return to the supplier',
    );
    expect(adjustmentLineProblem({ lot: recalled, location: store, unit, quantity: 1 }, today)?.message).toBe(
      'A recalled batch goes only into Quarantine',
    );
    expect(
      adjustmentLineProblem({ lot: recalled, location: { kind: 'quarantine' }, unit, quantity: 1 }, today),
    ).toBeNull();
  });

  it('values every line at cost, in and out alike', () => {
    const value = adjustmentValue([
      { baseQuantity: -3, unitCost: '2.5000' },
      { baseQuantity: 2, unitCost: '1.2500' },
    ]);
    expect(value.toString()).toBe('10.00');
  });

  it('needs approval only above a limit', () => {
    expect(needsApproval(Money.of('1000.01'), '1000.00')).toBe(true);
    expect(needsApproval(Money.of('1000.00'), '1000.00')).toBe(false);
    expect(needsApproval(Money.of('999999'), null)).toBe(false);
  });
});
