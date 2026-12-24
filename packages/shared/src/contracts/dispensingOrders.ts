import { z } from 'zod';
import { ApprovalInputSchema } from './access.js';
import { AllergyCheckInputSchema, AllergyCheckSchema } from './patients.js';
import { PRESCRIPTION_KINDS } from './prescriptions.js';
import { PRODUCT_CLASSES } from './products.js';
import { checkPrescriptionLinks, DiscountSchema, SaleLineRequestSchema, SalePaymentsSchema } from './sales.js';

/**
 * Dispensing orders: the two-step counter (#113, Phase 1 §5.3; ADR-0007 point 1). Where `pos.counter_mode` is
 * `two_step`, a technician or druggist prepares an order, a pharmacist verifies it and a cashier takes payment, which
 * completes an ordinary sale. The prescription rules of the sale (#112) apply unchanged: they are checked when the
 * order is prepared, when it is verified and again when it is paid, as stock and balances may have changed. An order
 * reserves nothing.
 */
export const DISPENSING_ORDER_STATUSES = ['open', 'verified', 'paid', 'cancelled'] as const;

/** `POST /dispensing-orders`: prepare an order from what was rung up at the counter. */
export const PrepareDispensingOrderRequestSchema = z
  .object({
    lines: z
      .array(
        z.object({
          unitId: SaleLineRequestSchema.shape.unitId,
          quantity: SaleLineRequestSchema.shape.quantity,
          prescriptionItemId: SaleLineRequestSchema.shape.prescriptionItemId,
        }),
      )
      .min(1)
      .max(100),
    prescriptionId: z
      .uuid()
      .nullish()
      .transform((value) => value ?? null)
      .meta({
        description:
          'The prescription the order dispenses, with at least one line naming one of its items; the rules of a ' +
          'sale that dispenses one apply (#112).',
      }),
    note: z
      .string()
      .trim()
      .max(200)
      .default('')
      .meta({ description: 'For the pharmacist and the cashier ("waiting outside"); may be empty.' }),
  })
  .superRefine(checkPrescriptionLinks);

/** `POST /dispensing-orders/{id}/verify`: the signed-in pharmacist verifies the order. */
export const VerifyDispensingOrderRequestSchema = z.object({
  counsellingNote: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((value) => value || null)
    .meta({ description: 'What the patient was told about taking the medicines (Phase 1 §5.3); optional.' }),
  allergyCheck: AllergyCheckInputSchema.optional().meta({
    description:
      "The pharmacist's acknowledgement of the patient's allergy record, with an override where a warning is raised " +
      '(#160; ALLERGY_CHECK_REQUIRED without it).',
  }),
});

/** `POST /dispensing-orders/{id}/cancel`. */
export const CancelDispensingOrderRequestSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

/** `POST /dispensing-orders/{id}/pay`: the cashier takes payment, which completes the sale. */
export const PayDispensingOrderRequestSchema = z.object({
  idempotencyKey: z.uuid().meta({
    description: 'Made by the cash desk once per payment; sending it again returns the same sale.',
  }),
  payments: SalePaymentsSchema,
  discount: DiscountSchema.optional().meta({ description: 'A discount off the whole sale, as at the counter.' }),
  approval: ApprovalInputSchema.optional().meta({
    description: "A second user's approval of a discount above the cashier's limit (APPROVAL_REQUIRED without it).",
  }),
  referenceApproval: ApprovalInputSchema.optional().meta({
    description:
      'A user with payments.reuse_reference approving a payment reference already used (PAYMENT_REFERENCE_USED without it).',
  }),
  customerId: z
    .uuid()
    .nullish()
    .transform((value) => value ?? null)
    .meta({ description: 'The credit customer, required with the credit method (#93).' }),
});

const who = z.object({ id: z.uuid(), name: z.string() });

export const DispensingOrderSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-DO-2026-000001' }),
    status: z.enum(DISPENSING_ORDER_STATUSES),
    note: z.string(),
    prescription: z
      .object({
        id: z.uuid(),
        number: z.string(),
        kind: z.enum(PRESCRIPTION_KINDS),
        serialNumber: z.string().nullable(),
      })
      .nullable(),
    patient: z.object({ id: z.uuid(), code: z.string(), fullName: z.string() }).nullable().meta({
      description: "The prescription's patient; null without one, or for a reader without patients.view.",
    }),
    controlled: z
      .boolean()
      .meta({ description: 'Whether a line is a controlled medicine: verified with rx.controlled.' }),
    lineCount: z.number().int(),
    preparedBy: who,
    preparedAt: z.iso.datetime({ offset: true }),
    verifiedBy: who.nullable(),
    verifiedAt: z.iso.datetime({ offset: true }).nullable(),
    cancelled: z.object({ by: who, at: z.iso.datetime({ offset: true }), reason: z.string() }).nullable(),
    sale: z.object({ id: z.uuid(), number: z.string() }).nullable().meta({ description: 'The sale that paid it.' }),
  })
  .meta({ id: 'DispensingOrderSummary' });

export const DispensingOrderSchema = DispensingOrderSummarySchema.extend({
  counsellingNote: z.string().nullable(),
  allergyCheck: AllergyCheckSchema.nullable().meta({
    description:
      'What the pharmacist acknowledged at verification (#160); null before, or for an order verified earlier.',
  }),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      product: z.object({
        id: z.uuid(),
        internalCode: z.string(),
        brandName: z.string(),
        productClass: z.enum(PRODUCT_CLASSES),
        genericId: z.uuid().nullable().meta({ description: 'Its generic: what a coded allergy is checked against.' }),
      }),
      unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable() }),
      quantity: z.number().int(),
      baseQuantity: z.number().int().meta({ description: 'The quantity in base units (tablets, ml…).' }),
      prescriptionItem: z.object({ id: z.uuid(), lineNo: z.number().int() }).nullable(),
    }),
  ),
}).meta({ id: 'DispensingOrder' });

/** `GET /dispensing-orders`: the branch's orders, newest first, found by search, a page at a time. */
export const DispensingOrderQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({
      description:
        "Words, each found in part of the order's or the prescription's number, the note, who prepared it, or the " +
        "patient's name or code (the patient only for a reader with patients.view).",
    }),
  status: z.enum(DISPENSING_ORDER_STATUSES).optional(),
  payable: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .meta({
      description:
        'true: only the orders the cash desk may take payment for (verified, or open with no prescription); false: the others.',
    }),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const DispensingOrderListSchema = z
  .object({
    orders: z.array(DispensingOrderSummarySchema),
    total: z.number().int().meta({ description: 'Orders found, on every page.' }),
  })
  .meta({ id: 'DispensingOrderList' });

export type DispensingOrderStatus = (typeof DISPENSING_ORDER_STATUSES)[number];
export type PrepareDispensingOrderRequest = z.output<typeof PrepareDispensingOrderRequestSchema>;
export type VerifyDispensingOrderRequest = z.output<typeof VerifyDispensingOrderRequestSchema>;
export type CancelDispensingOrderRequest = z.output<typeof CancelDispensingOrderRequestSchema>;
export type PayDispensingOrderRequest = z.output<typeof PayDispensingOrderRequestSchema>;
export type DispensingOrderSummary = z.infer<typeof DispensingOrderSummarySchema>;
export type DispensingOrder = z.infer<typeof DispensingOrderSchema>;
export type DispensingOrderQuery = z.output<typeof DispensingOrderQuerySchema>;
export type DispensingOrderList = z.infer<typeof DispensingOrderListSchema>;
