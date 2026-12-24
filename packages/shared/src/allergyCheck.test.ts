import { describe, expect, it } from 'vitest';
import { allergyCheckProblem, allergyWarnings } from './allergyCheck.js';
import type { AllergyRecord, PatientAllergy } from './contracts/patients.js';

const amoxicillin = { id: '0190a6a2-0000-7000-8000-000000000001', innName: 'Amoxicillin' };
const entry = (over: Partial<PatientAllergy>): PatientAllergy => ({
  id: '0190a6a2-0000-7000-8000-0000000000e1',
  generic: amoxicillin,
  substance: null,
  reactionType: 'allergy',
  reaction: null,
  severity: 'severe',
  source: 'patient_reported',
  recordedBy: { id: '0190a6a2-0000-7000-8000-0000000000a1', name: 'Hana' },
  recordedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
const record = (entries: PatientAllergy[], status: AllergyRecord['status'] = 'recorded'): AllergyRecord => ({
  status,
  changedAt: status === 'not_recorded' ? null : '2026-01-01T00:00:00.000000Z',
  changedBy: null,
  entries,
});
const amoxil = { productId: '0190a6a2-0000-7000-8000-0000000000b1', brandName: 'Amoxil', genericId: amoxicillin.id };
const paracetamol = {
  productId: '0190a6a2-0000-7000-8000-0000000000b2',
  brandName: 'Panadol',
  genericId: '0190a6a2-0000-7000-8000-000000000002',
};

describe('allergy warnings (#160)', () => {
  it('warns on a product of a coded generic, and only on that exact generic', () => {
    expect(allergyWarnings(record([entry({})]), [amoxil, paracetamol])).toEqual([
      {
        allergyId: entry({}).id,
        genericId: amoxicillin.id,
        innName: 'Amoxicillin',
        severity: 'severe',
        productId: amoxil.productId,
        brandName: 'Amoxil',
      },
    ]);
    expect(allergyWarnings(record([entry({})]), [paracetamol])).toEqual([]);
  });

  it('never matches free text, even when it names the product or the generic', () => {
    const uncoded = entry({ generic: null, substance: 'Amoxicillin (Amoxil)' });
    expect(allergyWarnings(record([uncoded]), [amoxil])).toEqual([]);
  });

  it('ignores a product without a generic, and warns once for the same product twice', () => {
    expect(allergyWarnings(record([entry({})]), [{ ...paracetamol, genericId: null }])).toEqual([]);
    expect(allergyWarnings(record([entry({})]), [amoxil, amoxil])).toHaveLength(1);
  });
});

describe('allergy check (#160)', () => {
  const seen = { recordSeen: '2026-01-01T00:00:00.000000Z' };
  const warned = allergyWarnings(record([entry({})]), [amoxil]);

  it('asks for a patient never asked to be recorded first, acknowledged or not', () => {
    expect(allergyCheckProblem(record([], 'not_recorded'), [], undefined)).toBe('not_recorded');
    expect(allergyCheckProblem(record([], 'not_recorded'), [], { recordSeen: 'x' })).toBe('not_recorded');
  });

  it('needs the record acknowledged as it stands', () => {
    expect(allergyCheckProblem(record([], 'no_known'), [], undefined)).toBe('not_acknowledged');
    expect(allergyCheckProblem(record([], 'no_known'), [], { recordSeen: '2025-12-31T00:00:00.000000Z' })).toBe(
      'changed',
    );
    expect(allergyCheckProblem(record([], 'no_known'), [], seen)).toBeNull();
    expect(allergyCheckProblem(record([entry({ generic: null, substance: 'Bees' })]), [], seen)).toBeNull();
  });

  it('never lets a warning pass silently: it needs an override', () => {
    expect(allergyCheckProblem(record([entry({})]), warned, seen)).toBe('override_required');
    const override = { reason: 'prescriber_confirmed' as const, note: 'Dr Alemu confirmed by phone' };
    expect(allergyCheckProblem(record([entry({})]), warned, { ...seen, override })).toBeNull();
  });
});
