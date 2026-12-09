import { describe, expect, it } from 'vitest';
import {
  CreateReferenceEntryRequestSchema,
  REFERENCE_KINDS,
  ReferenceEntryParamsSchema,
  referenceCodeProblem,
  UpdateReferenceEntryRequestSchema,
} from './catalogue.js';

describe('reference contracts', () => {
  it('check the code by kind', () => {
    expect(referenceCodeProblem('dosage-forms', 'eye_drops')).toBeUndefined();
    expect(referenceCodeProblem('dosage-forms', 'Eye drops')).toBe(REFERENCE_KINDS['dosage-forms'].code.hint);
    expect(referenceCodeProblem('countries', 'ET')).toBeUndefined();
    expect(referenceCodeProblem('countries', 'ETH')).toBe(REFERENCE_KINDS.countries.code.hint);
    expect(referenceCodeProblem('therapeutic-classes', 'J01CA04')).toBeUndefined();
    expect(referenceCodeProblem('therapeutic-classes', 'j01')).toBe(REFERENCE_KINDS['therapeutic-classes'].code.hint);
  });

  it('trim names, take known kinds, and need a change', () => {
    expect(CreateReferenceEntryRequestSchema.parse({ code: ' ET ', nameEn: ' Ethiopia ', nameAm: 'ኢትዮጵያ' })).toEqual({
      code: 'ET',
      nameEn: 'Ethiopia',
      nameAm: 'ኢትዮጵያ',
    });
    expect(
      ReferenceEntryParamsSchema.safeParse({ kind: 'roles', id: '01930000-0000-7000-8000-000000000001' }).success,
    ).toBe(false);
    expect(UpdateReferenceEntryRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateReferenceEntryRequestSchema.safeParse({ isActive: false }).success).toBe(true);
  });
});
