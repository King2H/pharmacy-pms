import { z } from 'zod';
import { gregorianMonthLength, isIsoDate, parseIsoDate, toIsoDate } from '../dates.js';
import { PHONE_PATTERN } from './suppliers.js';

/**
 * Patients (#109, FR-RX-1, G20): who a prescription is for. Many patients have no ID or phone, so only the name, sex
 * and date of birth (or age) are required. A patient who gives only an age gets a date of birth worked out from it,
 * marked as an estimate, so the age stays right in later years. The ID document is optional; controlled medicines
 * will require it (R4). Patients belong to the pharmacy, not a branch. Never deleted, only deactivated.
 */

export const PATIENT_SEXES = ['female', 'male'] as const;
export const PATIENT_ID_TYPES = ['kebele_id', 'national_id', 'passport', 'driving_licence', 'other'] as const;
export const MAX_PATIENT_AGE = 130;

export type PatientSex = (typeof PATIENT_SEXES)[number];
export type PatientIdType = (typeof PATIENT_ID_TYPES)[number];

/** The date of birth of someone who is `years` old on `today`, as near as the age says: the same day, years before. */
export function birthDateForAge(today: string, years: number): string {
  const { year, month, day } = parseIsoDate(today);
  const born = year - years;
  return toIsoDate({ year: born, month, day: Math.min(day, gregorianMonthLength(born, month)) });
}

/** Full years of age on `today` of someone born on `birthDate` (someone born on 29 February has a birthday on 1 March). */
export function ageOn(birthDate: string, today: string): number {
  const born = parseIsoDate(birthDate);
  const now = parseIsoDate(today);
  const birthdayPassed = now.month > born.month || (now.month === born.month && now.day >= born.day);
  return now.year - born.year - (birthdayPassed ? 0 : 1);
}

export const PatientSchema = z
  .object({
    id: z.uuid(),
    code: z.string().meta({ description: 'The patient number, P000001, P000002, …' }),
    fullName: z.string(),
    sex: z.enum(PATIENT_SEXES),
    birthDate: z.string().meta({ description: 'YYYY-MM-DD.' }),
    birthDateEstimated: z.boolean().meta({ description: 'Worked out from the age the patient gave.' }),
    phone: z.string().nullable(),
    idType: z.enum(PATIENT_ID_TYPES).nullable(),
    idNumber: z.string().nullable(),
    address: z.string().nullable(),
    allergies: z.string().nullable(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Patient' });

/** `GET /patients`: found by search, a page at a time. */
export const PatientQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the name, patient number, phone or ID number.' }),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const PatientListResponseSchema = z
  .object({ patients: z.array(PatientSchema), total: z.number().int() })
  .meta({ id: 'PatientList' });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

const phone = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ' '))
  .transform((value) => (value === '' ? null : value))
  .pipe(z.string().regex(PHONE_PATTERN, 'A phone number, e.g. +251 911 234567').nullable())
  .nullable();

const patientFields = {
  fullName: z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/g, ' '))
    .pipe(z.string().min(1).max(200)),
  sex: z.enum(PATIENT_SEXES),
  birthDate: z
    .string()
    .refine(isIsoDate, 'Write the date as YYYY-MM-DD')
    .refine((value) => value >= '1900-01-01', {
      message: 'Not before 1900',
    }),
  ageYears: z.number().int().min(0).max(MAX_PATIENT_AGE),
  phone,
  idType: z.enum(PATIENT_ID_TYPES).nullable(),
  idNumber: z
    .string()
    .trim()
    .toUpperCase()
    .max(40)
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  address: optionalText(500),
  allergies: optionalText(1000),
  notes: optionalText(2000),
};

const issue = (path: string, message: string) => ({ code: 'custom' as const, path: [path], message });

/** The ID document is its type and number together, or neither; a change gives both. */
function idDocument(body: { idType?: PatientIdType | null; idNumber?: string | null }, context: z.RefinementCtx): void {
  const typeGiven = body.idType !== undefined;
  if (typeGiven !== (body.idNumber !== undefined)) {
    context.addIssue(issue(typeGiven ? 'idNumber' : 'idType', 'Change the ID type and number together'));
  } else if (body.idType && !body.idNumber) {
    context.addIssue(issue('idNumber', 'Give the number of the ID document'));
  } else if (body.idNumber && !body.idType) {
    context.addIssue(issue('idType', 'Choose the kind of ID document'));
  }
}

/** A new patient: the name, sex and either the date of birth or the age (G20). Numbered by the system. */
export const CreatePatientRequestSchema = z
  .object({
    fullName: patientFields.fullName,
    sex: patientFields.sex,
    birthDate: patientFields.birthDate.optional(),
    ageYears: patientFields.ageYears.optional(),
    phone: patientFields.phone.optional().default(null),
    idType: patientFields.idType.optional().default(null),
    idNumber: patientFields.idNumber.optional().default(null),
    address: patientFields.address.optional().default(null),
    allergies: patientFields.allergies.optional().default(null),
    notes: patientFields.notes.optional().default(null),
  })
  .superRefine((body, context) => {
    if ((body.birthDate === undefined) === (body.ageYears === undefined)) {
      context.addIssue(issue('birthDate', 'Give the date of birth or the age'));
    }
    idDocument(body, context);
  });

/** The number is fixed once created; patients are deactivated, never deleted. */
export const UpdatePatientRequestSchema = z
  .object({ ...patientFields, isActive: z.boolean() })
  .partial()
  .superRefine((body, context) => {
    if (Object.keys(body).length === 0) context.addIssue(issue('', 'Change at least one field'));
    if (body.birthDate !== undefined && body.ageYears !== undefined) {
      context.addIssue(issue('ageYears', 'Give the date of birth or the age, not both'));
    }
    idDocument(body, context);
  });

export type Patient = z.infer<typeof PatientSchema>;
export type PatientQuery = z.output<typeof PatientQuerySchema>;
export type PatientListResponse = z.infer<typeof PatientListResponseSchema>;
export type CreatePatientRequest = z.output<typeof CreatePatientRequestSchema>;
export type UpdatePatientRequest = z.output<typeof UpdatePatientRequestSchema>;
