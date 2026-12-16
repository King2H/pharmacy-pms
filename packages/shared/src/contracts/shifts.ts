import { z } from 'zod';
import { DENOMINATIONS } from '../cash.js';
import { AMOUNT_PATTERN, Money } from '../money.js';

/**
 * Cash drawers and shifts (#86, FR-FIN-2, Phase 1 §5.6). Nobody sells without an open shift: a user's shift on one
 * drawer of the branch, opened with a float. Cash paid in or out during the shift has a reason and is audited. At the
 * close the cashier counts the drawer blind, by note and coin; the expected cash is derived from the shift's
 * documents (ADR-0016) and shown only once the count is in. A variance beyond `shift.variance_note_threshold` needs a
 * note. `shift.own` works one's own shift; `day.close` closes anyone's and keeps the drawers.
 */

const amount = (what: string) =>
  z
    .string()
    .trim()
    .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
    .refine((value) => !AMOUNT_PATTERN.test(value) || !Money.of(value).isNegative(), `${what} cannot be below zero`);

export const CashDrawerSchema = z
  .object({ id: z.uuid(), name: z.string(), isActive: z.boolean() })
  .meta({ id: 'CashDrawer' });

export const CashDrawerListResponseSchema = z
  .object({ drawers: z.array(CashDrawerSchema) })
  .meta({ id: 'CashDrawerList' });

export const CreateCashDrawerRequestSchema = z.object({ name: z.string().trim().min(1).max(60) });

export const UpdateCashDrawerRequestSchema = z
  .object({ name: z.string().trim().min(1).max(60), isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export const SHIFT_STATUSES = ['open', 'closed'] as const;
export const CASH_MOVEMENT_KINDS = ['pay_in', 'pay_out'] as const;

/** Notes and coins counted: how many of each, none when left out. */
export const DenominationCountSchema = z
  .partialRecord(z.enum(DENOMINATIONS), z.number().int().min(0).max(100000))
  .meta({ id: 'DenominationCount', description: 'How many of each note and coin, by value in birr ("200", "0.50").' });

export const CashMovementSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(CASH_MOVEMENT_KINDS),
    amount: z.string(),
    reason: z.string(),
    createdBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'CashMovement' });

const userRef = z.object({ id: z.uuid(), name: z.string() });

export const ShiftSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    drawer: z.object({ id: z.uuid(), name: z.string() }),
    user: userRef,
    businessDate: z.iso.date(),
    status: z.enum(SHIFT_STATUSES),
    openingFloat: z.string(),
    openedAt: z.iso.datetime({ offset: true }),
    closedAt: z.iso.datetime({ offset: true }).nullable(),
    countedCash: z.string().nullable(),
    variance: z.string().nullable(),
  })
  .meta({ id: 'ShiftSummary' });

export const ShiftSchema = ShiftSummarySchema.extend({
  closedBy: userRef.nullable(),
  payIns: z.string(),
  payOuts: z.string(),
  cashSales: z
    .string()
    .nullable()
    .meta({ description: 'Cash taken by sales in this shift; hidden with the expected cash.' }),
  cashRefunds: z
    .string()
    .nullable()
    .meta({ description: 'Cash paid back by returns and voids in this shift; hidden with the expected cash.' }),
  cashExpenses: z.string().nullable().meta({
    description:
      'Cash expenses paid from the drawer in this shift, less those voided while it was open (#127); hidden with the expected cash.',
  }),
  cashReceived: z.string().nullable().meta({
    description:
      'Cash customers paid on account in this shift, less payments voided while it was open (#128); hidden with the expected cash.',
  }),
  expectedCash: z.string().nullable().meta({
    description:
      'Float + cash sales − cash refunds + pay-ins − pay-outs − cash expenses. Null while the shift is open, unless the reader may close it for another user (the count is blind).',
  }),
  denominations: DenominationCountSchema.nullable(),
  varianceNote: z.string().nullable(),
  movements: z.array(CashMovementSchema),
}).meta({ id: 'Shift' });

/** `GET /shifts/current`: the signed-in user's open shift at this branch, if any. */
export const CurrentShiftResponseSchema = z.object({ shift: ShiftSchema.nullable() }).meta({ id: 'CurrentShift' });

export const ShiftQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: "Words, each found in part of the shift's number or the cashier's name." }),
  status: z.enum([...SHIFT_STATUSES, 'all']).default('all'),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const ShiftListResponseSchema = z
  .object({ shifts: z.array(ShiftSummarySchema), total: z.number().int() })
  .meta({ id: 'ShiftList' });

export const OpenShiftRequestSchema = z.object({ drawerId: z.uuid(), openingFloat: amount('The float') });

export const CashMovementRequestSchema = z.object({
  kind: z.enum(CASH_MOVEMENT_KINDS),
  amount: amount('The amount').refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), {
    message: 'More than zero',
  }),
  reason: z.string().trim().min(1).max(200),
});

export const CloseShiftRequestSchema = z.object({
  denominations: DenominationCountSchema,
  varianceNote: z
    .string()
    .trim()
    .max(500)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});

export type CashDrawer = z.infer<typeof CashDrawerSchema>;
export type CashDrawerListResponse = z.infer<typeof CashDrawerListResponseSchema>;
export type CreateCashDrawerRequest = z.output<typeof CreateCashDrawerRequestSchema>;
export type UpdateCashDrawerRequest = z.output<typeof UpdateCashDrawerRequestSchema>;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];
export type CashMovementKind = (typeof CASH_MOVEMENT_KINDS)[number];
export type CashMovement = z.infer<typeof CashMovementSchema>;
export type ShiftSummary = z.infer<typeof ShiftSummarySchema>;
export type Shift = z.infer<typeof ShiftSchema>;
export type CurrentShiftResponse = z.infer<typeof CurrentShiftResponseSchema>;
export type ShiftQuery = z.output<typeof ShiftQuerySchema>;
export type ShiftListResponse = z.infer<typeof ShiftListResponseSchema>;
export type OpenShiftRequest = z.output<typeof OpenShiftRequestSchema>;
export type CashMovementRequest = z.output<typeof CashMovementRequestSchema>;
export type CloseShiftRequest = z.output<typeof CloseShiftRequestSchema>;
