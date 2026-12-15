import { describe, expect, it } from 'vitest';
import { dispensingProblem, missingControlledDetails, verifyingPermission } from './dispensing.policy.js';

const items = [
  { id: 'i1', productId: 'amoxil', genericId: null, balance: 20 },
  { id: 'i2', productId: null, genericId: 'morphine', balance: 10 },
];
const line = (overrides: Partial<Parameters<typeof dispensingProblem>[2][number]>) => ({
  line: 0,
  productId: 'amoxil',
  genericId: 'amoxicillin',
  productClass: 'rx' as const,
  baseQuantity: 10,
  itemId: 'i1',
  ...overrides,
});

describe('dispensingProblem', () => {
  it('lets the prescribed product, or a brand of the prescribed generic, take up to the balance', () => {
    expect(
      dispensingProblem('controlled', items, [
        line({ baseQuantity: 20 }),
        line({ line: 1, productId: 'mst', genericId: 'morphine', productClass: 'controlled', itemId: 'i2' }),
      ]),
    ).toBeNull();
  });

  it('refuses an item of another prescription', () => {
    expect(dispensingProblem('normal', items, [line({ itemId: 'other' })])).toEqual({ kind: 'not_an_item', line: 0 });
  });

  it('refuses another product than the one prescribed, and a brand of another generic', () => {
    expect(dispensingProblem('normal', items, [line({ productId: 'augmentin' })])).toEqual({
      kind: 'not_prescribed',
      line: 0,
    });
    expect(dispensingProblem('normal', items, [line({ itemId: 'i2', genericId: 'codeine' })])).toEqual({
      kind: 'not_prescribed',
      line: 0,
    });
    expect(dispensingProblem('normal', items, [line({ itemId: 'i2', genericId: null })])).toEqual({
      kind: 'not_prescribed',
      line: 0,
    });
  });

  it('gives a controlled medicine only on a controlled prescription', () => {
    expect(
      dispensingProblem('normal', items, [line({ itemId: 'i2', genericId: 'morphine', productClass: 'controlled' })]),
    ).toEqual({ kind: 'controlled_on_normal', line: 0 });
  });

  it("adds up an item's lines against its balance", () => {
    expect(
      dispensingProblem('normal', items, [line({ baseQuantity: 12 }), line({ line: 1, baseQuantity: 9 })]),
    ).toEqual({ kind: 'balance_exceeded', line: 1, balance: 20 });
  });
});

describe('verifyingPermission', () => {
  it('asks for rx.controlled when a controlled medicine is given', () => {
    expect(verifyingPermission(['otc', 'rx'])).toBe('rx.dispense');
    expect(verifyingPermission(['rx', 'controlled'])).toBe('rx.controlled');
  });
});

describe('missingControlledDetails', () => {
  it("lists the prescriber's licence and the patient's ID document when they are missing", () => {
    expect(missingControlledDetails({ prescriberLicence: 'MD-1', patientIdNumber: 'K-1' })).toEqual([]);
    expect(missingControlledDetails({ prescriberLicence: null, patientIdNumber: null })).toEqual([
      'prescriberLicence',
      'patientIdDocument',
    ]);
  });
});
