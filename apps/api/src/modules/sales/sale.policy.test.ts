import { Money } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import {
  lateEntryProblem,
  lineBelowCost,
  lineProblem,
  paymentProblem,
  type PayingMethod,
  type SellableUnit,
} from './sale.policy.js';

const unit: SellableUnit = { productActive: true, productClass: 'otc', unitActive: true, unitSellable: true };

describe('lineProblem', () => {
  it('sells an active OTC unit at its price', () => {
    expect(lineProblem(unit, '45.00', false)).toBeNull();
  });

  it('refuses a switched-off product or unit, or a unit not sold', () => {
    expect(lineProblem({ ...unit, productActive: false }, '1', false)).toBe('unit_not_sellable');
    expect(lineProblem({ ...unit, unitActive: false }, '1', false)).toBe('unit_not_sellable');
    expect(lineProblem({ ...unit, unitSellable: false }, '1', false)).toBe('unit_not_sellable');
  });

  it('sells prescription and controlled medicines only on a line that dispenses a prescription', () => {
    expect(lineProblem({ ...unit, productClass: 'rx' }, '1', false)).toBe('prescription_required');
    expect(lineProblem({ ...unit, productClass: 'controlled' }, '1', false)).toBe('prescription_required');
    expect(lineProblem({ ...unit, productClass: 'rx' }, '1', true)).toBeNull();
    expect(lineProblem({ ...unit, productClass: 'controlled' }, '1', true)).toBeNull();
  });

  it('needs a price in force', () => {
    expect(lineProblem(unit, undefined, false)).toBe('price_missing');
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

  it('takes a reference and a payer on referenced methods only, never on cash or credit (#122)', () => {
    const credit: PayingMethod = { kind: 'credit', requiresReference: false, isActive: true };
    expect(paymentProblem(telebirr, { reference: 'TX1', payer: '0911223344', tendered: null }, true)).toBeNull();
    expect(paymentProblem(cash, { reference: 'R1', tendered: null }, true)).toBe('reference_not_taken');
    expect(paymentProblem(cash, { reference: null, payer: 'Abebe', tendered: null }, true)).toBe('payer_not_taken');
    expect(paymentProblem(credit, { reference: 'R1', tendered: null }, true)).toBe('reference_not_taken');
    expect(paymentProblem(credit, { reference: null, payer: 'Abebe', tendered: null }, true)).toBe('payer_not_taken');
  });

  it('refuses a switched-off method, and takes customer credit like any other method', () => {
    expect(paymentProblem({ ...telebirr, isActive: false }, { reference: 'TX', tendered: null }, true)).toBe(
      'method_inactive',
    );
    expect(paymentProblem({ kind: 'credit', requiresReference: false, isActive: true }, none, true)).toBeNull();
  });
});

describe('lineBelowCost', () => {
  const line = (gross: string, lineTotal: string, lots: [quantity: number, unitCost: string][]) => ({
    gross: Money.of(gross),
    lineTotal: Money.of(lineTotal),
    lots: lots.map(([quantity, unitCost]) => ({ quantity, unitCost })),
  });

  it('finds the first discounted line whose total is less than its lots at cost', () => {
    // 10 tablets from two lots: 6 × 2.0000 + 4 × 2.5000 = 22.
    const lots: [number, string][] = [
      [6, '2.0000'],
      [4, '2.5000'],
    ];
    expect(lineBelowCost([line('50', '22', lots)])).toBeNull();
    expect(lineBelowCost([line('50', '50', lots), line('50', '21.99', lots)])).toBe(1);
  });

  it('never refuses a line without a discount, even priced below cost', () => {
    expect(lineBelowCost([line('5', '5', [[1, '6.0000']])])).toBeNull();
  });
});

describe('lateEntryProblem', () => {
  const entered = new Date('2026-12-24T09:00:00Z');
  const before = (ms: number) => new Date(entered.getTime() - ms);
  const day = 24 * 60 * 60 * 1000;

  it('accepts a time in the past within the limit, up to the limit itself', () => {
    expect(lateEntryProblem(before(60_000), entered, 7)).toBeNull();
    expect(lateEntryProblem(entered, entered, 7)).toBeNull();
    expect(lateEntryProblem(before(7 * day), entered, 7)).toBeNull();
  });

  it('refuses a time after the entry', () => {
    expect(lateEntryProblem(new Date(entered.getTime() + 1), entered, 7)).toBe('future');
  });

  it('refuses a time older than the limit', () => {
    expect(lateEntryProblem(before(7 * day + 1), entered, 7)).toBe('too_old');
    expect(lateEntryProblem(before(2 * day), entered, 1)).toBe('too_old');
  });
});
