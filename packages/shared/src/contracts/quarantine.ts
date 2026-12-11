import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { MAX_QUANTITY } from '../quantity.js';
import { BatchSummarySchema, DocumentRefSchema } from './batches.js';
import { BATCH_STATUSES, LocationSummarySchema, LOT_SOURCES } from './stock.js';

/**
 * Stock in Quarantine (#68, FR-BAT-6, Phase 1 §5.4): expired, recalled, blocked, damaged or returned stock waits
 * there, and leaves only by a disposal or a return to the supplier. Both documents take whole base units of lots at
 * a Quarantine location of the signed-in branch.
 */

/** Why stock in Quarantine is held back: the batch first, then the expiry; `held` when it was only moved there. */
export const QUARANTINE_REASONS = ['recalled', 'blocked', 'expired', 'held'] as const;
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];

export const MAX_QUARANTINE_LINES = 200;

export const QuarantineLotSchema = z
  .object({
    lotId: z.uuid(),
    location: LocationSummarySchema,
    product: BatchSummarySchema.shape.product,
    batchId: z.uuid(),
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    batchStatus: z.enum(BATCH_STATUSES),
    reason: z.enum(QUARANTINE_REASONS),
    quantity: z.number().int().meta({ description: 'Base units in this Quarantine location.' }),
    unitCost: z.string().nullable().meta({ description: 'Of one base unit; null without costs.view.' }),
    source: z.enum(LOT_SOURCES),
    receivedFrom: DocumentRefSchema.meta({ description: 'The document that brought the lot in (GRN, OPN, ADJ…).' }),
  })
  .meta({ id: 'QuarantineLot' });
export type QuarantineLot = z.output<typeof QuarantineLotSchema>;

export const QuarantineStockResponseSchema = z
  .object({ lots: z.array(QuarantineLotSchema).meta({ description: 'First to expire first.' }) })
  .meta({ id: 'QuarantineStock' });
export type QuarantineStockResponse = z.output<typeof QuarantineStockResponseSchema>;

/** One lot at one Quarantine location, in whole base units. */
export const QuarantineLineInputSchema = z.object({
  lotId: z.uuid(),
  locationId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_QUANTITY).meta({ description: 'Base units taken out.' }),
});
export type QuarantineLineInput = z.output<typeof QuarantineLineInputSchema>;

/** The lines of a document leaving Quarantine: at least one, each lot and location once. */
export const quarantineLines = z
  .array(QuarantineLineInputSchema)
  .min(1)
  .max(MAX_QUARANTINE_LINES)
  .superRefine((lines, ctx) => {
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const key = `${line.lotId}|${line.locationId}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [index, 'lotId'], message: 'This lot and location is on another line' });
      }
      seen.add(key);
    });
  });

/** A line of a posted disposal or supplier return. */
export const QuarantineLineSchema = z.object({
  lineNo: z.number().int(),
  lot: z.object({
    id: z.uuid(),
    batchId: z.uuid(),
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
  }),
  product: BatchSummarySchema.shape.product,
  location: LocationSummarySchema,
  quantity: z.number().int().meta({ description: 'Base units.' }),
  unitCost: z.string().nullable().meta({ description: 'Of one base unit; null without costs.view.' }),
  value: z.string().nullable().meta({ description: 'quantity × unitCost; null without costs.view.' }),
});
export type QuarantineLine = z.output<typeof QuarantineLineSchema>;
