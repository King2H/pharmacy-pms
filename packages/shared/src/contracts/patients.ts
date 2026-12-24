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

/**
 * The allergy record (#160, revised review CA-04 §4.1). Its status tells *not asked* (not recorded) from *none* (no
 * known allergies, confirmed by a user on a date) and from *has entries*. An entry's substance is a generic of the
 * catalogue (coded: the only kind ever checked against what is dispensed) or free text (uncoded: never matched).
 */
export const ALLERGY_STATUSES = ['not_recorded', 'no_known', 'recorded'] as const;
export const ALLERGY_REACTION_TYPES = ['allergy', 'intolerance', 'other_reaction', 'unknown'] as const;
export const ALLERGY_SEVERITIES = ['mild', 'moderate', 'severe', 'unknown'] as const;
export const ALLERGY_SOURCES = ['patient_reported', 'clinician_documented'] as const;

export type AllergyStatus = (typeof ALLERGY_STATUSES)[number];
export type AllergyReactionType = (typeof ALLERGY_REACTION_TYPES)[number];
export type AllergySeverity = (typeof ALLERGY_SEVERITIES)[number];
export type AllergySource = (typeof ALLERGY_SOURCES)[number];

const AllergyUserSchema = z.object({ id: z.uuid(), name: z.string() });

export const PatientAllergySchema = z
  .object({
    id: z.uuid(),
    generic: z
      .object({ id: z.uuid(), innName: z.string() })
      .nullable()
      .meta({ description: 'Coded: the generic the patient reacts to. Null for an uncoded entry.' }),
    substance: z
      .string()
      .nullable()
      .meta({ description: 'Uncoded: what the patient said, as written. Never matched.' }),
    reactionType: z.enum(ALLERGY_REACTION_TYPES),
    reaction: z.string().nullable(),
    severity: z.enum(ALLERGY_SEVERITIES),
    source: z.enum(ALLERGY_SOURCES),
    recordedBy: AllergyUserSchema,
    recordedAt: z.string(),
  })
  .meta({ id: 'PatientAllergy' });

export const AllergyRecordSchema = z
  .object({
    status: z.enum(ALLERGY_STATUSES),
    changedAt: z
      .string()
      .nullable()
      .meta({ description: 'When the record last changed (its version); null while not recorded.' }),
    changedBy: AllergyUserSchema.nullable(),
    entries: z.array(PatientAllergySchema).meta({ description: 'The entries not removed, oldest first.' }),
  })
  .meta({ id: 'AllergyRecord' });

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
    allergyRecord: AllergyRecordSchema,
    earlierAllergyNotes: z
      .string()
      .nullable()
      .meta({ description: 'Free text from before structured records: shown, never matched; may only be cleared.' }),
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
  notes: optionalText(2000),
};

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/g, ' '))
    .pipe(z.string().min(1).max(max));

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
  .object({
    ...patientFields,
    isActive: z.boolean(),
    earlierAllergyNotes: z.null().meta({ description: 'Clears the earlier notes, once moved into entries.' }),
  })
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

/** `POST /patients/{id}/allergies`: one entry, coded (a generic) or uncoded (the substance as the patient said it). */
export const AddPatientAllergyRequestSchema = z
  .object({
    genericId: z.uuid().optional(),
    substance: requiredText(200).optional(),
    reactionType: z.enum(ALLERGY_REACTION_TYPES),
    reaction: optionalText(500).optional().default(null),
    severity: z.enum(ALLERGY_SEVERITIES),
    source: z.enum(ALLERGY_SOURCES),
  })
  .superRefine((body, context) => {
    if ((body.genericId === undefined) === (body.substance === undefined)) {
      context.addIssue(issue('genericId', 'Choose a generic, or write the substance if it is not in the list'));
    }
  });

/** `POST /patients/{id}/allergies/{allergyId}/remove`: an entry made in error; it stays on file. */
export const RemovePatientAllergyRequestSchema = z.object({ reason: requiredText(500) });

/** `PUT /patients/{id}/allergy-status`: the patient confirmed they have no known allergies. */
export const SetAllergyStatusRequestSchema = z.object({ status: z.literal('no_known') });

export const PatientAllergyParamsSchema = z.object({ id: z.uuid(), allergyId: z.uuid() });

/**
 * The allergy check at verification (#160 Part 2). The pharmacist acknowledges the record they saw (`recordSeen`, its
 * `changedAt`): a patient never asked (*not recorded*) is asked and recorded first, and a record that changed since is
 * shown again. A current entry coded with the generic of a product being dispensed raises a warning; it never passes
 * silently: the pharmacist goes on only with an override, a reason from the list and a note. Free text is never
 * matched, nor ingredients or classes. The reasons and their wording await the pilot pharmacist's sign-off.
 */
export const ALLERGY_OVERRIDE_REASONS = [
  'tolerated_before',
  'prescriber_confirmed',
  'entry_incorrect',
  'benefit_outweighs_risk',
  'other',
] as const;
export type AllergyOverrideReason = (typeof ALLERGY_OVERRIDE_REASONS)[number];

/** Why a verification was refused for its allergy check (`details.reason` of ALLERGY_CHECK_REQUIRED). */
export const ALLERGY_CHECK_PROBLEMS = ['not_recorded', 'not_acknowledged', 'changed', 'override_required'] as const;
export type AllergyCheckProblem = (typeof ALLERGY_CHECK_PROBLEMS)[number];

export const AllergyCheckInputSchema = z
  .strictObject({
    recordSeen: z.string().min(1).meta({ description: "The allergy record's changedAt as the pharmacist saw it." }),
    override: z
      .strictObject({ reason: z.enum(ALLERGY_OVERRIDE_REASONS), note: requiredText(500) })
      .optional()
      .meta({ description: 'Needed when a warning is raised: the reason and a note.' }),
  })
  .meta({ id: 'AllergyCheckInput' });

export const AllergyWarningSchema = z
  .object({
    allergyId: z.uuid(),
    genericId: z.uuid(),
    innName: z.string(),
    severity: z.enum(ALLERGY_SEVERITIES),
    productId: z.uuid(),
    brandName: z.string(),
  })
  .meta({ id: 'AllergyWarning' });

export const AllergyCheckSchema = z
  .object({
    status: z.enum(ALLERGY_STATUSES),
    recordAt: z.string(),
    warnings: z.array(AllergyWarningSchema),
    override: z.object({ reason: z.enum(ALLERGY_OVERRIDE_REASONS), note: z.string() }).nullable(),
    checkedBy: AllergyUserSchema,
    checkedAt: z.string(),
  })
  .meta({ id: 'AllergyCheck' });

export type AllergyCheckInput = z.output<typeof AllergyCheckInputSchema>;
export type AllergyWarning = z.infer<typeof AllergyWarningSchema>;
export type AllergyCheck = z.infer<typeof AllergyCheckSchema>;
export type PatientAllergy = z.infer<typeof PatientAllergySchema>;
export type AllergyRecord = z.infer<typeof AllergyRecordSchema>;
export type AddPatientAllergyRequest = z.infer<typeof AddPatientAllergyRequestSchema>;
export type RemovePatientAllergyRequest = z.infer<typeof RemovePatientAllergyRequestSchema>;
export type SetAllergyStatusRequest = z.infer<typeof SetAllergyStatusRequestSchema>;
