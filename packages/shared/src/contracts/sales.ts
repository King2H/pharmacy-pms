import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { ApprovalInputSchema } from './access.js';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';
import { PRODUCT_CLASSES, TAX_CATEGORIES } from './products.js';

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

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * A discount (#89, FR-POS-4): a percent of the price or an amount in birr off it. Above the seller's limit (their
 * roles' `discountLimitPercent`) a second user approves it; a discount that takes a line below its cost is refused
 * unless `pos.allow_below_cost` is on.
 */
export const DiscountSchema = z
  .union([
    z.strictObject({
      percent: z
        .string()
        .trim()
        .regex(PERCENT_PATTERN, 'A percentage such as 5 or 12.5')
        .refine((value) => {
          if (!PERCENT_PATTERN.test(value)) return true;
          const percent = Money.of(value);
          return percent.isPositive() && !percent.greaterThan(Money.of('100'));
        }, 'More than 0 and at most 100'),
    }),
    z.strictObject({ amount: positiveAmount }),
  ])
  .meta({ id: 'Discount', description: 'A percent of the price, or an amount in birr off it.' });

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
  discount: DiscountSchema.optional().meta({ description: "The line's own discount, off quantity × price." }),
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
  discount: DiscountSchema.optional().meta({
    description: "A discount off the whole sale, after the lines' own: spread over the lines in proportion to them.",
  }),
  approval: ApprovalInputSchema.optional().meta({
    description:
      "A second user's approval of a discount above the seller's limit (APPROVAL_REQUIRED without it). Not part " +
      'of the request the idempotency key stands for.',
  }),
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
  discount: z.string().meta({ description: "The line's own discount." }),
  saleDiscount: z.string().meta({ description: "The line's share of the sale discount." }),
  lineTotal: z.string().meta({ description: 'Quantity × unit price, less both discounts.' }),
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
    discountTotal: z.string().meta({ description: 'All the discounts, added up.' }),
    subtotal: z.string().meta({ description: 'The line totals added up: after discounts, tax included.' }),
    taxTotal: z.string(),
    rounding: z.string(),
    total: z.string(),
    change: z.string().meta({ description: 'Cash handed back.' }),
    lines: z.array(SaleLineSchema),
    payments: z.array(SalePaymentSchema),
  })
  .meta({ id: 'Sale' });

/** `GET /counter/settings`: what the counter needs to show the same total the sale will record. */
export const CounterSettingsSchema = z
  .object({
    cashRounding: z
      .enum(['0.50', '1.00'])
      .nullable()
      .meta({ description: 'Cash totals round to this increment (pos.cash_rounding); null: no rounding.' }),
    discountLimitPercent: z.string().nullable().meta({
      description:
        "The share of a line's price the signed-in seller may take off without approval, in percent; null: no limit.",
    }),
  })
  .meta({ id: 'CounterSettings' });

/**
 * `GET /counter/products/{id}`: a product as the counter sells it now: its sellable units at their prices, the
 * base units a sale could take, and the expiry of the lot FEFO would take first (#88).
 */
export const CounterProductSchema = z
  .object({
    id: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    productClass: z.enum(PRODUCT_CLASSES).meta({ description: 'rx and controlled are dispensed, not sold here.' }),
    sellable: z.number().int().meta({ description: 'Base units a sale could take now.' }),
    nearestExpiry: z.iso.date().nullable(),
    units: z.array(
      z.object({
        id: z.uuid(),
        nameEn: z.string(),
        nameAm: z.string().nullable(),
        factor: z.number().int(),
        price: z.string().meta({ description: 'Price of one, tax included.' }),
      }),
    ),
  })
  .meta({ id: 'CounterProduct' });

export type SaleLineRequest = z.input<typeof SaleLineRequestSchema>;
export type SalePaymentRequest = z.input<typeof SalePaymentRequestSchema>;
export type CompleteSaleRequest = z.output<typeof CompleteSaleRequestSchema>;
export type SaleLineLot = z.infer<typeof SaleLineLotSchema>;
export type SaleLine = z.infer<typeof SaleLineSchema>;
export type SalePayment = z.infer<typeof SalePaymentSchema>;
export type Sale = z.infer<typeof SaleSchema>;
export type CounterSettings = z.infer<typeof CounterSettingsSchema>;
export type CounterProduct = z.infer<typeof CounterProductSchema>;
