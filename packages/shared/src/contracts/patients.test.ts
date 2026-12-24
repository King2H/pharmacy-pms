import { describe, expect, it } from 'vitest';
import {
  AddPatientAllergyRequestSchema,
  ageOn,
  birthDateForAge,
  CreatePatientRequestSchema,
  PatientQuerySchema,
  RemovePatientAllergyRequestSchema,
  SetAllergyStatusRequestSchema,
  UpdatePatientRequestSchema,
} from './patients.js';

describe('Patient ages', () => {
  it('works out a date of birth from an age, on the same day of the year', () => {
    expect(birthDateForAge('2026-12-14', 34)).toBe('1992-12-14');
    expect(birthDateForAge('2026-12-14', 0)).toBe('2026-12-14');
    expect(birthDateForAge('2024-02-29', 1)).toBe('2023-02-28');
  });

  it('counts full years, the birthday included', () => {
    expect(ageOn('1992-12-14', '2026-12-14')).toBe(34);
    expect(ageOn('1992-12-15', '2026-12-14')).toBe(33);
    expect(ageOn('1992-11-30', '2026-12-14')).toBe(34);
    expect(ageOn('1993-01-01', '2026-12-14')).toBe(33);
    expect(ageOn('2026-12-14', '2026-12-14')).toBe(0);
    expect(ageOn('2024-02-29', '2025-02-28')).toBe(0);
    expect(ageOn('2024-02-29', '2025-03-01')).toBe(1);
  });
});

describe('Patient requests', () => {
  it('reads a new patient with only the minimum fields (G20)', () => {
    expect(CreatePatientRequestSchema.parse({ fullName: '  Abebe   Kebede ', sex: 'male', ageYears: 40 })).toEqual({
      fullName: 'Abebe Kebede',
      sex: 'male',
      ageYears: 40,
      phone: null,
      idType: null,
      idNumber: null,
      address: null,
      notes: null,
    });
  });

  it('tidies the phone and the ID number, and takes empty fields as none', () => {
    expect(
      CreatePatientRequestSchema.parse({
        fullName: 'Almaz',
        sex: 'female',
        birthDate: '1990-05-01',
        phone: '+251  911 234567',
        idType: 'kebele_id',
        idNumber: ' ab-123 ',
        notes: ' ',
        address: ' Bole ',
      }),
    ).toMatchObject({
      phone: '+251 911 234567',
      idNumber: 'AB-123',
      notes: null,
      address: 'Bole',
      birthDate: '1990-05-01',
    });
    expect(CreatePatientRequestSchema.parse({ fullName: 'A', sex: 'male', ageYears: 1, phone: '' }).phone).toBe(null);
  });

  it('needs the date of birth or the age, not both and not neither', () => {
    expect(CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'male' }).success).toBe(false);
    expect(
      CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'male', ageYears: 3, birthDate: '2020-01-01' })
        .success,
    ).toBe(false);
    expect(CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'male', ageYears: 131 }).success).toBe(false);
    expect(CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'male', birthDate: '1899-12-31' }).success).toBe(
      false,
    );
    expect(CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'male', birthDate: '2020-02-30' }).success).toBe(
      false,
    );
    expect(CreatePatientRequestSchema.safeParse({ fullName: ' ', sex: 'male', ageYears: 3 }).success).toBe(false);
    expect(CreatePatientRequestSchema.safeParse({ fullName: 'A', sex: 'x', ageYears: 3 }).success).toBe(false);
  });

  it('takes the ID type and number together', () => {
    const base = { fullName: 'A', sex: 'male', ageYears: 30 };
    const issues = (body: object) =>
      CreatePatientRequestSchema.safeParse({ ...base, ...body }).error?.issues.map((i) => i.path.join('.'));
    expect(issues({ idType: 'passport' })).toEqual(['idNumber']);
    expect(issues({ idNumber: 'EP123' })).toEqual(['idType']);
    expect(issues({ idType: 'passport', idNumber: 'EP123' })).toBeUndefined();
  });

  it('changes at least one field, the ID document whole, and the date of birth or the age', () => {
    expect(UpdatePatientRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdatePatientRequestSchema.safeParse({ idType: 'passport' }).success).toBe(false);
    expect(UpdatePatientRequestSchema.safeParse({ idNumber: 'X1' }).success).toBe(false);
    expect(UpdatePatientRequestSchema.parse({ idType: null, idNumber: '' })).toEqual({ idType: null, idNumber: null });
    expect(UpdatePatientRequestSchema.safeParse({ ageYears: 3, birthDate: '2020-01-01' }).success).toBe(false);
    expect(UpdatePatientRequestSchema.parse({ isActive: false, ageYears: 5 })).toEqual({
      isActive: false,
      ageYears: 5,
    });
  });

  it('finds active patients a page at a time by default', () => {
    expect(PatientQuerySchema.parse({ search: ' abe ' })).toEqual({
      search: 'abe',
      status: 'active',
      page: 1,
      pageSize: 50,
    });
  });
});

describe('Allergy requests (#160)', () => {
  const entry = { reactionType: 'allergy', severity: 'severe', source: 'patient_reported' };
  const genericId = '0190a6a2-0000-7000-8000-000000000001';

  it('takes a coded entry (a generic) or an uncoded one (the substance), never both or neither', () => {
    expect(AddPatientAllergyRequestSchema.parse({ ...entry, genericId })).toEqual({
      ...entry,
      genericId,
      reaction: null,
    });
    expect(AddPatientAllergyRequestSchema.parse({ ...entry, substance: '  Bee   stings ', reaction: ' ' })).toEqual({
      ...entry,
      substance: 'Bee stings',
      reaction: null,
    });
    expect(AddPatientAllergyRequestSchema.safeParse(entry).success).toBe(false);
    expect(AddPatientAllergyRequestSchema.safeParse({ ...entry, genericId, substance: 'Amoxil' }).success).toBe(false);
    expect(AddPatientAllergyRequestSchema.safeParse({ ...entry, substance: '   ' }).success).toBe(false);
  });

  it('asks for the type, severity and source, from their lists', () => {
    for (const field of ['reactionType', 'severity', 'source'] as const) {
      expect(AddPatientAllergyRequestSchema.safeParse({ ...entry, genericId, [field]: undefined }).success).toBe(false);
      expect(AddPatientAllergyRequestSchema.safeParse({ ...entry, genericId, [field]: 'other' }).success).toBe(false);
    }
  });

  it('removes only with a reason, confirms only "no known", and only clears the earlier notes', () => {
    expect(RemovePatientAllergyRequestSchema.safeParse({ reason: '  ' }).success).toBe(false);
    expect(SetAllergyStatusRequestSchema.safeParse({ status: 'no_known' }).success).toBe(true);
    expect(SetAllergyStatusRequestSchema.safeParse({ status: 'recorded' }).success).toBe(false);
    expect(UpdatePatientRequestSchema.parse({ earlierAllergyNotes: null })).toEqual({ earlierAllergyNotes: null });
    expect(UpdatePatientRequestSchema.safeParse({ earlierAllergyNotes: 'Sulfa' }).success).toBe(false);
  });
});
