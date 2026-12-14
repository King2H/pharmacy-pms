import { describe, expect, it } from 'vitest';
import {
  CreateFacilityRequestSchema,
  CreatePrescriberRequestSchema,
  FacilityQuerySchema,
  PrescriberQuerySchema,
  UpdateFacilityRequestSchema,
  UpdatePrescriberRequestSchema,
} from './prescribers.js';

describe('Health facility requests', () => {
  it('reads a new facility, tidying its name and phone and taking empty fields as none', () => {
    expect(
      CreateFacilityRequestSchema.parse({
        name: ' Black  Lion Hospital ',
        kind: 'hospital',
        phone: '+251  11 551 7611',
      }),
    ).toEqual({ name: 'Black Lion Hospital', kind: 'hospital', town: null, phone: '+251 11 551 7611' });
    expect(CreateFacilityRequestSchema.parse({ name: 'X', kind: 'clinic', town: ' Adama ', phone: '' })).toMatchObject({
      town: 'Adama',
      phone: null,
    });
    expect(CreateFacilityRequestSchema.parse({ name: 'X', kind: 'clinic', town: ' ' }).town).toBe(null);
  });

  it('refuses an empty name, an unknown kind and a bad phone', () => {
    expect(CreateFacilityRequestSchema.safeParse({ name: ' ', kind: 'clinic' }).success).toBe(false);
    expect(CreateFacilityRequestSchema.safeParse({ name: 'X', kind: 'spa' }).success).toBe(false);
    expect(CreateFacilityRequestSchema.safeParse({ name: 'X', kind: 'clinic', phone: '12' }).success).toBe(false);
  });

  it('changes at least one field', () => {
    expect(UpdateFacilityRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateFacilityRequestSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });
});

describe('Prescriber requests', () => {
  it('reads a new prescriber, the licence number in capitals', () => {
    expect(
      CreatePrescriberRequestSchema.parse({
        fullName: ' Dr.  Hana Tesfaye ',
        profession: 'physician',
        licenceNumber: ' md-1234 ',
      }),
    ).toEqual({
      fullName: 'Dr. Hana Tesfaye',
      profession: 'physician',
      licenceNumber: 'MD-1234',
      facilityId: null,
      phone: null,
    });
    expect(
      CreatePrescriberRequestSchema.parse({ fullName: 'A', profession: 'nurse', licenceNumber: '' }).licenceNumber,
    ).toBe(null);
  });

  it('refuses an unknown profession or facility id, and an empty change', () => {
    expect(CreatePrescriberRequestSchema.safeParse({ fullName: 'A', profession: 'healer' }).success).toBe(false);
    expect(
      CreatePrescriberRequestSchema.safeParse({ fullName: 'A', profession: 'nurse', facilityId: 'x' }).success,
    ).toBe(false);
    expect(UpdatePrescriberRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdatePrescriberRequestSchema.parse({ facilityId: null })).toEqual({ facilityId: null });
  });

  it('finds active records a page at a time by default', () => {
    for (const schema of [FacilityQuerySchema, PrescriberQuerySchema]) {
      expect(schema.parse({ search: ' bole ' })).toEqual({ search: 'bole', status: 'active', page: 1, pageSize: 50 });
    }
  });
});
