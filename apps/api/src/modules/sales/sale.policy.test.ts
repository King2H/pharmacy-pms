import { describe, expect, it } from 'vitest';
import { lineProblem, paymentProblem, type PayingMethod, type SellableUnit } from './sale.policy.js';

const unit: SellableUnit = { productActive: true, productClass: 'otc', unitActive: true, unitSellable: true };

describe('lineProblem', () => {
  it('sells an active OTC unit at its price', () => {
    expect(lineProblem(unit, '45.00')).toBeNull();
  });

  it('refuses a switched-off product or unit, or a unit not sold', () => {
    expect(lineProblem({ ...unit, productActive: false }, '1')).toBe('unit_not_sellable');
    expect(lineProblem({ ...unit, unitActive: false }, '1')).toBe('unit_not_sellable');
    expect(lineProblem({ ...unit, unitSellable: false }, '1')).toBe('unit_not_sellable');
  });

  it('leaves prescription and controlled medicines to dispensing', () => {
    expect(lineProblem({ ...unit, productClass: 'rx' }, '1')).toBe('prescription_required');
    expect(lineProblem({ ...unit, productClass: 'controlled' }, '1')).toBe('prescription_required');
  });

  it('needs a price in force', () => {
    expect(lineProblem(unit, undefined)).toBe('price_missing');
  });
});

describe('paymentProblem', () => {
  const cash: PayingMethod = { kind: 'cash', requiresReference: false, isActive: true };
  const telebirr: PayingMethod = { kind: 'mobile_money', requiresReference: true, isActive: true };
  const none = { reference: null, tendered: null };

  it('takes cash, with or without what was tendered', () => {
    expect(paymentProblem(cash, none, true)).toBeNull();
    expect(paymentProblem(cash, { reference: null, tendered: '100' }, true)).toBeNull();
    expect(paymentProblem(cash, { reference: null, tendered: '10' }, false)).toBe('tendered_too_little');
  });

  it('needs the reference a method requires, and no tendered amount but for cash', () => {
    expect(paymentProblem(telebirr, none, true)).toBe('reference_required');
    expect(paymentProblem(telebirr, { reference: 'TX1', tendered: null }, true)).toBeNull();
    expect(paymentProblem(telebirr, { reference: 'TX1', tendered: '50' }, true)).toBe('tendered_not_cash');
  });

  it('refuses a switched-off method and customer credit until credit sales', () => {
    expect(paymentProblem({ ...telebirr, isActive: false }, { reference: 'TX', tendered: null }, true)).toBe(
      'method_inactive',
    );
    expect(paymentProblem({ kind: 'credit', requiresReference: false, isActive: true }, none, true)).toBe(
      'credit_not_offered',
    );
  });
});
