import { z } from 'zod';
import { isIsoDate } from '../dates.js';
import { AllergyRecordSchema } from './patients.js';

/**
 * Prescriptions (#111, FR-RX-3, G19, R3–R4): a paper prescription as the pharmacy received it, its items, what was
 * dispensed against each to date, and the photo or scan of the paper. A controlled-medicine prescription carries
 * the serial number of the special form and allows no refills (R4). It is valid for a set number of days from
 * its issue date (settings `rx.validity_days`, `rx.controlled_validity_days`, R3). Its state is worked out:
 * cancelled, dispensed (nothing left), expired, partly dispensed or open.
 */

export const PRESCRIPTION_KINDS = ['normal', 'controlled'] as const;
export const PRESCRIPTION_STATES = ['open', 'partly_dispensed', 'dispensed', 'expired', 'cancelled'] as const;
export const MAX_PRESCRIPTION_ITEMS = 30;
export const MAX_PRESCRIPTION_REFILLS = 12;
export const MAX_PRESCRIBED_QUANTITY = 100000;

/** The files a prescription may have: photos and scans. */
export const ATTACHMENT_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
/** 5 MB: a phone photo of a page, well past what a prescription needs. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_RECORD = 10;

export type PrescriptionKind = (typeof PRESCRIPTION_KINDS)[number];
export type PrescriptionState = (typeof PRESCRIPTION_STATES)[number];
export type AttachmentMediaType = (typeof ATTACHMENT_MEDIA_TYPES)[number];

export function isAttachmentMediaType(value: string): value is AttachmentMediaType {
  return (ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(value);
}

/** What may still be dispensed of an item: every fill (the first and the refills) less what was given. */
export function itemBalance(item: { quantity: number; refills: number; dispensedQuantity: number }): number {
  return Math.max(0, item.quantity * (item.refills + 1) - item.dispensedQuantity);
}

const isoDate = z.string().refine(isIsoDate, 'Write the date as YYYY-MM-DD');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

const requiredText = (max: number) => z.string().trim().min(1).max(max);

// Responses

export const AttachmentSchema = z
  .object({
    id: z.uuid(),
    fileName: z.string(),
    mediaType: z.enum(ATTACHMENT_MEDIA_TYPES),
    byteSize: z.number().int(),
    createdAt: z.string(),
  })
  .meta({ id: 'Attachment' });

export const PrescriptionItemSchema = z
  .object({
    id: z.uuid(),
    lineNo: z.number().int(),
    generic: z.object({ id: z.uuid(), innName: z.string() }).nullable(),
    product: z
      .object({ id: z.uuid(), internalCode: z.string(), brandName: z.string(), productClass: z.string() })
      .nullable(),
    dose: z.string().nullable(),
    frequency: z.string().nullable(),
    duration: z.string().nullable(),
    route: z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() }).nullable(),
    quantity: z.number().int().meta({ description: 'Base units for one fill.' }),
    refills: z.number().int().meta({ description: 'More fills allowed after the first.' }),
    dispensedQuantity: z.number().int().meta({ description: 'Base units given to date.' }),
    balance: z.number().int().meta({ description: 'Base units that may still be given.' }),
    instructions: z.string().nullable(),
  })
  .meta({ id: 'PrescriptionItem' });

const party = {
  patient: z.object({ id: z.uuid(), code: z.string(), fullName: z.string() }),
  prescriber: z.object({ id: z.uuid(), fullName: z.string(), licenceNumber: z.string().nullable() }),
};

export const PrescriptionSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    branch: z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() }),
    patient: party.patient.extend({
      sex: z.string(),
      birthDate: z.string(),
      allergyRecord: AllergyRecordSchema,
      earlierAllergyNotes: z.string().nullable(),
    }),
    prescriber: party.prescriber,
    facility: z.object({ id: z.uuid(), name: z.string(), town: z.string().nullable() }).nullable(),
    issueDate: z.string(),
    kind: z.enum(PRESCRIPTION_KINDS),
    serialNumber: z.string().nullable(),
    validUntil: z.string(),
    notes: z.string().nullable(),
    state: z.enum(PRESCRIPTION_STATES),
    cancellation: z.object({ at: z.string(), by: z.string().nullable(), reason: z.string() }).nullable(),
    items: z.array(PrescriptionItemSchema),
    attachments: z.array(AttachmentSchema),
    createdAt: z.string(),
    createdBy: z.string().nullable(),
  })
  .meta({ id: 'Prescription' });

export const PrescriptionSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    patient: party.patient,
    prescriber: party.prescriber,
    issueDate: z.string(),
    validUntil: z.string(),
    kind: z.enum(PRESCRIPTION_KINDS),
    serialNumber: z.string().nullable(),
    state: z.enum(PRESCRIPTION_STATES),
    itemCount: z.number().int(),
  })
  .meta({ id: 'PrescriptionSummary' });

export const PrescriptionQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in the number, serial number, patient (name, number) or prescriber.' }),
  state: z
    .enum(['all', 'active', ...PRESCRIPTION_STATES])
    .default('all')
    .meta({ description: 'active: open or partly dispensed.' }),
  kind: z.enum(PRESCRIPTION_KINDS).optional(),
  patientId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const PrescriptionListResponseSchema = z
  .object({ prescriptions: z.array(PrescriptionSummarySchema), total: z.number().int() })
  .meta({ id: 'PrescriptionList' });

// Requests

export const PrescriptionItemRequestSchema = z
  .object({
    genericId: z.uuid().nullable().default(null),
    productId: z.uuid().nullable().default(null),
    dose: optionalText(100).default(null),
    frequency: optionalText(100).default(null),
    duration: optionalText(100).default(null),
    routeId: z.uuid().nullable().default(null),
    quantity: z.number().int().min(1).max(MAX_PRESCRIBED_QUANTITY),
    refills: z.number().int().min(0).max(MAX_PRESCRIPTION_REFILLS).default(0),
    instructions: optionalText(500).default(null),
  })
  .refine((item) => (item.genericId === null) !== (item.productId === null), {
    message: 'Choose a generic or a product',
    path: ['genericId'],
  });

/** A prescription as entered (and, while nothing was dispensed, as corrected: the whole of it again). */
export const PrescriptionRequestSchema = z
  .object({
    patientId: z.uuid(),
    prescriberId: z.uuid(),
    facilityId: z.uuid().nullable().default(null),
    issueDate: isoDate,
    kind: z.enum(PRESCRIPTION_KINDS),
    serialNumber: z
      .string()
      .trim()
      .max(40)
      .transform((value) => (value === '' ? null : value.toUpperCase()))
      .nullable()
      .default(null),
    notes: optionalText(1000).default(null),
    items: z.array(PrescriptionItemRequestSchema).min(1).max(MAX_PRESCRIPTION_ITEMS),
  })
  .superRefine((rx, ctx) => {
    if (rx.kind === 'controlled' && rx.serialNumber === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['serialNumber'],
        message: 'A controlled prescription needs the serial number of its form',
      });
    }
    if (rx.kind === 'normal' && rx.serialNumber !== null) {
      ctx.addIssue({ code: 'custom', path: ['serialNumber'], message: 'Only a controlled prescription has one' });
    }
    if (rx.kind === 'controlled') {
      rx.items.forEach((item, index) => {
        if (item.refills > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index, 'refills'],
            message: 'A controlled prescription allows no refills',
          });
        }
      });
    }
  });

export const CancelPrescriptionRequestSchema = z.object({ reason: requiredText(500) });

export const AttachmentParamsSchema = z.object({ id: z.uuid(), attachmentId: z.uuid() });

export const AttachmentUploadQuerySchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .meta({ description: "The file's name as the user chose it; the file itself is the request body." }),
});

export type Attachment = z.infer<typeof AttachmentSchema>;
export type PrescriptionItem = z.infer<typeof PrescriptionItemSchema>;
export type Prescription = z.infer<typeof PrescriptionSchema>;
export type PrescriptionSummary = z.infer<typeof PrescriptionSummarySchema>;
export type PrescriptionQuery = z.infer<typeof PrescriptionQuerySchema>;
export type PrescriptionListResponse = z.infer<typeof PrescriptionListResponseSchema>;
export type PrescriptionItemRequest = z.infer<typeof PrescriptionItemRequestSchema>;
export type PrescriptionRequest = z.infer<typeof PrescriptionRequestSchema>;
export type PrescriptionRequestInput = z.input<typeof PrescriptionRequestSchema>;
export type CancelPrescriptionRequest = z.infer<typeof CancelPrescriptionRequestSchema>;
