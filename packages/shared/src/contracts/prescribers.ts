import { z } from 'zod';
import { PHONE_PATTERN } from './suppliers.js';

/**
 * Prescribers and health facilities (#110, FR-RX-2): who writes prescriptions and where. A prescriber's licence
 * number is optional here and required on controlled prescriptions (R4, #112). Kept by the counter's clinical staff
 * (patients.manage); never deleted, only deactivated.
 */

export const FACILITY_KINDS = ['hospital', 'health_centre', 'clinic', 'health_post', 'other'] as const;
export const PRESCRIBER_PROFESSIONS = ['physician', 'health_officer', 'nurse', 'midwife', 'dentist', 'other'] as const;

export type FacilityKind = (typeof FACILITY_KINDS)[number];
export type PrescriberProfession = (typeof PRESCRIBER_PROFESSIONS)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

const name = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ' '))
  .pipe(z.string().min(1).max(200));

const phone = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ' '))
  .transform((value) => (value === '' ? null : value))
  .pipe(z.string().regex(PHONE_PATTERN, 'A phone number, e.g. +251 911 234567').nullable())
  .nullable();

/** A page of records found by search: every word in part of the record, best match first. */
const listQuery = (searchDescription: string) =>
  z.object({
    search: z.string().trim().max(100).optional().meta({ description: searchDescription }),
    status: z.enum(['active', 'inactive', 'all']).default('active'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  });

const atLeastOne = (body: object) => Object.keys(body).length > 0;

// Health facilities

export const FacilitySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(FACILITY_KINDS),
    town: z.string().nullable(),
    phone: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'HealthFacility' });

export const FacilityQuerySchema = listQuery('Words, each found in part of the name or town.');

export const FacilityListResponseSchema = z
  .object({ facilities: z.array(FacilitySchema), total: z.number().int() })
  .meta({ id: 'HealthFacilityList' });

const facilityFields = { name, kind: z.enum(FACILITY_KINDS), town: optionalText(100), phone };

/** A new health facility; its name is unique in its town. */
export const CreateFacilityRequestSchema = z.object({
  name: facilityFields.name,
  kind: facilityFields.kind,
  town: facilityFields.town.optional().default(null),
  phone: facilityFields.phone.optional().default(null),
});

export const UpdateFacilityRequestSchema = z
  .object({ ...facilityFields, isActive: z.boolean() })
  .partial()
  .refine(atLeastOne, 'Change at least one field');

// Prescribers

export const PrescriberSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    profession: z.enum(PRESCRIBER_PROFESSIONS),
    licenceNumber: z.string().nullable(),
    facility: z
      .object({ id: z.uuid(), name: z.string(), town: z.string().nullable() })
      .nullable()
      .meta({ description: 'Where the prescriber works, if known.' }),
    phone: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Prescriber' });

export const PrescriberQuerySchema = listQuery(
  "Words, each found in part of the prescriber's name or licence number, or of their facility's name.",
);

export const PrescriberListResponseSchema = z
  .object({ prescribers: z.array(PrescriberSchema), total: z.number().int() })
  .meta({ id: 'PrescriberList' });

const prescriberFields = {
  fullName: name,
  profession: z.enum(PRESCRIBER_PROFESSIONS),
  licenceNumber: z
    .string()
    .trim()
    .toUpperCase()
    .max(40)
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  facilityId: z.uuid().nullable(),
  phone,
};

/** A new prescriber; one licence number belongs to one prescriber. */
export const CreatePrescriberRequestSchema = z.object({
  fullName: prescriberFields.fullName,
  profession: prescriberFields.profession,
  licenceNumber: prescriberFields.licenceNumber.optional().default(null),
  facilityId: prescriberFields.facilityId.optional().default(null),
  phone: prescriberFields.phone.optional().default(null),
});

export const UpdatePrescriberRequestSchema = z
  .object({ ...prescriberFields, isActive: z.boolean() })
  .partial()
  .refine(atLeastOne, 'Change at least one field');

export type Facility = z.infer<typeof FacilitySchema>;
export type FacilityQuery = z.output<typeof FacilityQuerySchema>;
export type FacilityListResponse = z.infer<typeof FacilityListResponseSchema>;
export type CreateFacilityRequest = z.output<typeof CreateFacilityRequestSchema>;
export type UpdateFacilityRequest = z.output<typeof UpdateFacilityRequestSchema>;
export type Prescriber = z.infer<typeof PrescriberSchema>;
export type PrescriberQuery = z.output<typeof PrescriberQuerySchema>;
export type PrescriberListResponse = z.infer<typeof PrescriberListResponseSchema>;
export type CreatePrescriberRequest = z.output<typeof CreatePrescriberRequestSchema>;
export type UpdatePrescriberRequest = z.output<typeof UpdatePrescriberRequestSchema>;
