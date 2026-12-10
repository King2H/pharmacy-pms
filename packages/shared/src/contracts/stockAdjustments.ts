import { z } from 'zod';
import { EXPIRY_PRECISIONS, parseExpiry } from '../expiry.js';
import { MAX_QUANTITY } from '../quantity.js';
import { ApprovalInputSchema } from './access.js';
import { BATCH_NO_PATTERN, BATCH_STATUSES, LocationSummarySchema, LOT_SOURCES } from './stock.js';

/**
 * Stock adjustments (#65, FR-INV-4): stock added to or taken from lots at a location, with a reason code and a
 * note. Posted when sent, at the lot's cost, and never changed; a mistake is put right by another adjustment.
 * Above the user's limit (the highest of their roles') a second user approves it (`inventory.adjust_approve`).
 */

/**
 * Why stock changed. Damage, breakage and loss only take stock out; found stock only comes in (and may be a batch
 * the branch has no lot of); a correction goes either way.
 */
export const ADJUSTMENT_REASONS = ['damage', 'breakage', 'loss', 'found', 'correction'] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/** The direction each reason allows: stock in (+1), out (-1), or either (0). */
export const ADJUSTMENT_DIRECTION: Record<AdjustmentReason, -1 | 0 | 1> = {
  damage: -1,
  breakage: -1,
  loss: -1,
  found: 1,
  correction: 0,
};

export const MAX_STOCK_ADJUSTMENT_LINES = 200;

const optional = <T extends z.ZodType>(schema: T) => schema.nullable().default(null);

/**
 * One lot at one location: an existing lot (`lotId`), or found stock of a batch the branch has no lot of
 * (`batchNo` and `expiry`, of the unit's product), which becomes a new lot.
 */
export const StockAdjustmentLineInputSchema = z
  .object({
    lotId: optional(z.uuid()),
    batchNo: optional(
      z.string().trim().toUpperCase().regex(BATCH_NO_PATTERN, 'Letters, digits and / . _ - only, up to 40'),
    ),
    expiry: optional(
      z
        .string()
        .transform((text, ctx) => {
          const expiry = parseExpiry(text);
          if (!expiry) ctx.addIssue({ code: 'custom', message: 'A date (2027-03-15) or a month (03/2027)' });
          return expiry ?? z.NEVER;
        })
        .meta({ description: 'As printed: 2027-03-15, 15/03/2027, or a month, 03/2027 (its last day).' }),
    ),
    mfgDate: optional(z.iso.date()),
    locationId: z.uuid(),
    productUnitId: z.uuid().meta({ description: 'The unit the quantity is counted in (a box, a strip, a tablet).' }),
    quantity: z
      .number()
      .int()
      .min(-MAX_QUANTITY)
      .max(MAX_QUANTITY)
      .refine((quantity) => quantity !== 0, 'Not zero')
      .meta({ description: 'Above zero adds stock, below zero takes it away.' }),
  })
  .superRefine((line, ctx) => {
    if (line.lotId !== null) {
      if (line.batchNo !== null || line.expiry !== null) {
        ctx.addIssue({ code: 'custom', path: ['batchNo'], message: 'Give a lot or a new batch, not both' });
      }
      return;
    }
    if (line.batchNo === null) ctx.addIssue({ code: 'custom', path: ['batchNo'], message: 'Required' });
    if (line.expiry === null) ctx.addIssue({ code: 'custom', path: ['expiry'], message: 'Required' });
  });

/** `POST /stock-adjustments`: posts at once. Above the user's limit it needs `approval`, or answers APPROVAL_REQUIRED. */
export const CreateStockAdjustmentRequestSchema = z
  .object({
    reason: z.enum(ADJUSTMENT_REASONS),
    note: z.string().trim().min(3).max(500).meta({ description: 'What happened, for whoever reads it later.' }),
    lines: z.array(StockAdjustmentLineInputSchema).min(1).max(MAX_STOCK_ADJUSTMENT_LINES),
    approval: ApprovalInputSchema.optional(),
  })
  .superRefine((adjustment, ctx) => {
    const direction = ADJUSTMENT_DIRECTION[adjustment.reason];
    const seen = new Set<string>();
    adjustment.lines.forEach((line, index) => {
      if (direction !== 0 && Math.sign(line.quantity) !== direction) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'quantity'],
          message: direction > 0 ? 'Found stock is added: above zero' : 'This reason takes stock out: below zero',
        });
      }
      if (line.lotId === null && line.quantity < 0) {
        ctx.addIssue({ code: 'custom', path: ['lines', index, 'quantity'], message: 'A new batch is only added' });
      }
      if (line.lotId === null && adjustment.reason !== 'found' && adjustment.reason !== 'correction') {
        ctx.addIssue({ code: 'custom', path: ['lines', index, 'batchNo'], message: 'Choose a lot the branch holds' });
      }
      const key =
        line.lotId !== null
          ? `${line.lotId}|${line.locationId}`
          : `${line.productUnitId}|${line.batchNo}|${line.expiry?.date}|${line.locationId}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, line.lotId !== null ? 'lotId' : 'batchNo'],
          message: 'This lot and location is on another line',
        });
      }
      seen.add(key);
    });
  });
export type CreateStockAdjustmentRequest = z.output<typeof CreateStockAdjustmentRequestSchema>;
/** What a client sends: the expiry as printed, defaults left out. */
export type CreateStockAdjustmentBody = z.input<typeof CreateStockAdjustmentRequestSchema>;

export const StockAdjustmentQuerySchema = z.object({
  reason: z.enum([...ADJUSTMENT_REASONS, 'all']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockAdjustmentQuery = z.output<typeof StockAdjustmentQuerySchema>;

const value = z.string().nullable().meta({ description: 'At lot cost; null without costs.view.' });

export const StockAdjustmentSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    reason: z.enum(ADJUSTMENT_REASONS),
    businessDate: z.iso.date(),
    lines: z.number().int(),
    value: value.meta({ description: "The lines' values in or out alike, at lot cost; null without costs.view." }),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    approvedBy: z.string().nullable(),
  })
  .meta({ id: 'StockAdjustmentSummary' });
export type StockAdjustmentSummary = z.output<typeof StockAdjustmentSummarySchema>;

export const StockAdjustmentLineSchema = z
  .object({
    lineNo: z.number().int(),
    lot: z.object({
      id: z.uuid(),
      batchNo: z.string(),
      expiryDate: z.iso.date(),
      expiryPrecision: z.enum(EXPIRY_PRECISIONS),
      batchStatus: z.enum(BATCH_STATUSES),
      source: z.enum(LOT_SOURCES),
    }),
    product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
    location: LocationSummarySchema,
    unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
    quantity: z.number().int().meta({ description: 'In the unit: above zero in, below zero out.' }),
    baseQuantity: z.number().int(),
    unitCost: z.string().nullable().meta({ description: 'Of one base unit; null without costs.view.' }),
    value: value.meta({ description: 'baseQuantity × unitCost, signed; null without costs.view.' }),
  })
  .meta({ id: 'StockAdjustmentLine' });
export type StockAdjustmentLine = z.output<typeof StockAdjustmentLineSchema>;

export const StockAdjustmentSchema = StockAdjustmentSummarySchema.omit({ lines: true })
  .extend({
    note: z.string(),
    approvalReason: z.string().nullable(),
    lines: z.array(StockAdjustmentLineSchema),
  })
  .meta({ id: 'StockAdjustment' });
export type StockAdjustment = z.output<typeof StockAdjustmentSchema>;

export const StockAdjustmentListResponseSchema = z
  .object({ adjustments: z.array(StockAdjustmentSummarySchema), total: z.number().int() })
  .meta({ id: 'StockAdjustmentList' });
export type StockAdjustmentListResponse = z.output<typeof StockAdjustmentListResponseSchema>;
