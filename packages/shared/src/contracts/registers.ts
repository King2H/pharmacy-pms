import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { PATIENT_ID_TYPES } from './patients.js';
import { PRESCRIPTION_KINDS } from './prescriptions.js';
import { CONTROLLED_SCHEDULES, PRODUCT_CLASSES } from './products.js';

/**
 * The registers of a pharmacy (#114, FR-RX-5, FR-RPT-7, Phase 1 §3.2 R4): the controlled drug register, read from the
 * stock ledger (ADR-0016), and the prescription register, read from the sales that dispensed prescriptions. Both are
 * reports of the signed-in branch over a period; neither is stored.
 */

/** The longest period a register covers in one read. */
export const MAX_REGISTER_DAYS = 366;

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

const period = {
  from: z.iso.date().optional().meta({ description: 'First business date; the first of this month by default.' }),
  to: z.iso.date().optional().meta({ description: 'Last business date (not after today); today by default.' }),
};
const checkPeriod = (value: { from?: string | undefined; to?: string | undefined }, context: z.RefinementCtx) => {
  if (value.from && value.to && value.from > value.to) {
    context.addIssue({ code: 'custom', path: ['to'], message: 'The period ends before it starts' });
  } else if (value.from && value.to && days(value.from, value.to) >= MAX_REGISTER_DAYS) {
    context.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_REGISTER_DAYS} days at a time` });
  }
};

/** How a document moved a controlled medicine, by the ledger's document type. */
export const REGISTER_ENTRY_KINDS = [
  'opening',
  'receipt',
  'sale',
  'void',
  'return',
  'adjustment',
  'count',
  'disposal',
  'supplier_return',
  'batch_correction',
  'other',
] as const;
export type RegisterEntryKind = (typeof REGISTER_ENTRY_KINDS)[number];

/** `GET /controlled-register`. */
export const ControlledRegisterQuerySchema = z
  .object({ ...period, productId: z.uuid().optional().meta({ description: 'One controlled product.' }) })
  .superRefine(checkPeriod);
export type ControlledRegisterQuery = z.output<typeof ControlledRegisterQuerySchema>;

const who = z.object({ id: z.uuid(), name: z.string() });

export const ControlledRegisterEntrySchema = z
  .object({
    businessDate: z.iso.date(),
    at: z.iso.datetime({ offset: true }).meta({ description: 'When it was recorded: the order of the register.' }),
    kind: z.enum(REGISTER_ENTRY_KINDS),
    document: z.object({ type: z.string(), id: z.uuid(), number: z.string().nullable() }),
    batch: z.object({
      id: z.uuid(),
      batchNo: z.string(),
      expiryDate: z.iso.date(),
      expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    }),
    quantityIn: z.number().int().meta({ description: 'Base units received (0 for an issue).' }),
    quantityOut: z.number().int().meta({ description: 'Base units issued (0 for a receipt).' }),
    balance: z.number().int().meta({ description: "The product's balance at the branch after this entry." }),
    batchBalance: z.number().int().meta({ description: "The batch's balance at the branch after this entry." }),
    party: z
      .string()
      .nullable()
      .meta({ description: 'Who it came from or went to: the supplier, or the sale a return or void undid.' }),
    reason: z.string().nullable().meta({ description: 'Why stock was adjusted, counted out or disposed of.' }),
    dispensing: z
      .object({
        sale: z.object({ id: z.uuid(), number: z.string() }),
        prescription: z.object({ id: z.uuid(), number: z.string(), serialNumber: z.string().nullable() }),
        patient: z
          .object({
            id: z.uuid(),
            code: z.string(),
            fullName: z.string(),
            idType: z.enum(PATIENT_ID_TYPES).nullable(),
            idNumber: z.string().nullable(),
          })
          .nullable()
          .meta({ description: 'Null for a reader without patients.view.' }),
        prescriber: z.object({ fullName: z.string(), licenceNumber: z.string().nullable() }),
        verifiedBy: who,
      })
      .nullable()
      .meta({ description: 'For a sale, its void or a return: the prescription it dispensed.' }),
    by: z.string().nullable().meta({ description: 'Who recorded it.' }),
  })
  .meta({ id: 'ControlledRegisterEntry' });
export type ControlledRegisterEntry = z.output<typeof ControlledRegisterEntrySchema>;

export const ControlledRegisterProductSchema = z
  .object({
    product: z.object({
      id: z.uuid(),
      internalCode: z.string(),
      brandName: z.string(),
      strength: z.string().nullable(),
      controlledSchedule: z.enum(CONTROLLED_SCHEDULES).nullable(),
    }),
    opening: z.number().int().meta({ description: 'Base units held at the start of the period.' }),
    received: z.number().int(),
    issued: z.number().int(),
    closing: z.number().int().meta({ description: 'opening + received − issued: held at the end of the period.' }),
    entries: z.array(ControlledRegisterEntrySchema),
  })
  .meta({ id: 'ControlledRegisterProduct' });
export type ControlledRegisterProduct = z.output<typeof ControlledRegisterProductSchema>;

export const ControlledRegisterSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    products: z
      .array(ControlledRegisterProductSchema)
      .meta({ description: 'Every controlled product held or moved in the period, by name.' }),
  })
  .meta({ id: 'ControlledRegister' });
export type ControlledRegister = z.output<typeof ControlledRegisterSchema>;

/** `GET /prescription-register` and `GET /patients/{id}/dispensing`. */
export const PrescriptionRegisterQuerySchema = z
  .object({
    ...period,
    productId: z.uuid().optional().meta({ description: 'Only dispensings of this product.' }),
    kind: z.enum(PRESCRIPTION_KINDS).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .superRefine(checkPeriod);
export type PrescriptionRegisterQuery = z.output<typeof PrescriptionRegisterQuerySchema>;

/** `GET /patients/{id}/dispensing`: a patient's whole history, newest first. */
export const DispensingHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type DispensingHistoryQuery = z.output<typeof DispensingHistoryQuerySchema>;

export const DispensingRecordSchema = z
  .object({
    sale: z.object({ id: z.uuid(), number: z.string() }),
    businessDate: z.iso.date(),
    at: z.iso.datetime({ offset: true }),
    voided: z.boolean().meta({ description: 'The sale was voided: what it gave was given back.' }),
    prescription: z.object({
      id: z.uuid(),
      number: z.string(),
      kind: z.enum(PRESCRIPTION_KINDS),
      serialNumber: z.string().nullable(),
      issueDate: z.iso.date(),
    }),
    patient: z
      .object({ id: z.uuid(), code: z.string(), fullName: z.string() })
      .nullable()
      .meta({ description: 'Null for a reader without patients.view.' }),
    prescriber: z.object({ fullName: z.string(), licenceNumber: z.string().nullable() }),
    verifiedBy: who,
    lines: z.array(
      z.object({
        product: z.object({
          id: z.uuid(),
          internalCode: z.string(),
          brandName: z.string(),
          productClass: z.enum(PRODUCT_CLASSES),
        }),
        baseQuantity: z.number().int(),
        itemLineNo: z.number().int().meta({ description: 'The prescription item it was given from.' }),
      }),
    ),
  })
  .meta({ id: 'DispensingRecord' });
export type DispensingRecord = z.output<typeof DispensingRecordSchema>;

export const PrescriptionRegisterSchema = z
  .object({
    from: z.iso.date().nullable().meta({ description: "The period read; null for a patient's whole history." }),
    to: z.iso.date().nullable(),
    entries: z.array(DispensingRecordSchema),
    total: z.number().int(),
  })
  .meta({ id: 'PrescriptionRegister' });
export type PrescriptionRegister = z.output<typeof PrescriptionRegisterSchema>;

/** `POST /stock-counts/{id}/controlled-sign-off`. */
export const ControlledSignOffRequestSchema = z.object({
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((value) => value || null)
    .meta({ description: 'Why a controlled line differs from the ledger; required when one does.' }),
});
export type ControlledSignOffRequest = z.output<typeof ControlledSignOffRequestSchema>;
