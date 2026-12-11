import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';
import { TAX_CATEGORIES } from './products.js';

/**
 * Completing a counter sale (#87, FR-POS-2, FR-POS-3, FR-POS-6, FR-BAT-3, Phase 1 §5.2). One request, one
 * transaction: lines in any sellable unit at the price in force, stock taken by FEFO (or from a chosen lot, G5),
 * paid in full across one or more methods, in the seller's open shift. A sale is never changed afterwards. The same
 * `idempotencyKey` sent again returns the sale it made; with another body it is refused. Needs pos.sell.
 */

const positiveAmount = z
  .string()
  .trim()
  .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
  .refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), 'More than zero');

export const SaleLineRequestSchema = z.object({
  unitId: z.uuid().meta({ description: 'The sellable unit (tablet, strip, box…) sold.' }),
  quantity: z.number().int().min(1).max(100000).meta({ description: 'How many of the unit.' }),
  lot: z
    .object({
      lotId: z.uuid(),
      locationId: z.uuid(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional()
    .meta({
      description:
        'Take this lot first instead of the one FEFO picks (the opened strip, the pack in hand). Another lot than ' +
        "FEFO's needs inventory.fefo_override and a reason.",
    }),
});

export const SalePaymentRequestSchema = z.object({
  methodId: z.uuid(),
  amount: positiveAmount.meta({ description: 'What this method pays of the total.' }),
  reference: z
    .string()
    .trim()
    .max(80)
    .nullish()
    .transform((value) => value || null)
    .meta({ description: 'The transaction id, where the method requires one.' }),
  tendered: positiveAmount
    .nullish()
    .transform((value) => value ?? null)
    .meta({ description: 'Cash only: what the customer handed over; the change is worked out from it.' }),
});

export const CompleteSaleRequestSchema = z.object({
  idempotencyKey: z.uuid().meta({
    description: 'Made by the counter once per sale; sending the sale again with it returns the same sale.',
  }),
  lines: z.array(SaleLineRequestSchema).min(1).max(100),
  payments: z
    .array(SalePaymentRequestSchema)
    .min(1)
    .max(10)
    .refine(
      (payments) => new Set(payments.map((payment) => payment.methodId)).size === payments.length,
      'Each method once',
    ),
});

const unitCost = z.string().nullable().meta({ description: 'Cost of one base unit; null without costs.view.' });

export const SaleLineLotSchema = z.object({
  lotId: z.uuid(),
  batchNo: z.string(),
  expiryDate: z.iso.date(),
  locationId: z.uuid(),
  quantity: z.number().int().meta({ description: 'Base units taken from the lot at the location.' }),
  unitCost,
});

export const SaleLineSchema = z.object({
  lineNo: z.number().int(),
  product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
  unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
  quantity: z.number().int(),
  baseQuantity: z.number().int(),
  unitPrice: z.string().meta({ description: 'Price of one of the unit, tax included.' }),
  taxCategory: z.enum(TAX_CATEGORIES),
  taxRate: z.string().meta({ description: 'Percent.' }),
  taxAmount: z.string().meta({ description: 'Tax included in the line total.' }),
  lineTotal: z.string(),
  fefoOverrideReason: z.string().nullable(),
  lots: z.array(SaleLineLotSchema),
});

export const SalePaymentSchema = z.object({
  method: z.object({
    id: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string().nullable(),
    kind: z.enum(PAYMENT_METHOD_KINDS),
  }),
  amount: z.string(),
  reference: z.string().nullable(),
  tendered: z.string().nullable(),
  change: z.string().nullable(),
});

export const SaleSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SAL-2026-000001' }),
    businessDate: z.iso.date(),
    shiftId: z.uuid(),
    soldBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime({ offset: true }),
    subtotal: z.string(),
    taxTotal: z.string(),
    rounding: z.string(),
    total: z.string(),
    change: z.string().meta({ description: 'Cash handed back.' }),
    lines: z.array(SaleLineSchema),
    payments: z.array(SalePaymentSchema),
  })
  .meta({ id: 'Sale' });

export type SaleLineRequest = z.input<typeof SaleLineRequestSchema>;
export type SalePaymentRequest = z.input<typeof SalePaymentRequestSchema>;
export type CompleteSaleRequest = z.output<typeof CompleteSaleRequestSchema>;
export type SaleLineLot = z.infer<typeof SaleLineLotSchema>;
export type SaleLine = z.infer<typeof SaleLineSchema>;
export type SalePayment = z.infer<typeof SalePaymentSchema>;
export type Sale = z.infer<typeof SaleSchema>;
