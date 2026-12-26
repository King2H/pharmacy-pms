import { z } from 'zod';
import { EXPIRY_PRECISIONS, parseExpiry } from '../expiry.js';
import { BATCH_NO_PATTERN } from './stock.js';

/**
 * Batch corrections (#167, revised review CA-19): a lot number or expiry mistyped on a posted goods receipt or
 * opening stock. What is left of the lot, at every location, moves into a new lot of the corrected batch, at the same
 * cost and from the same document; what was already sold or moved stays as it was posted. Needs `batches.correct`.
 */

/** `POST /batch-corrections`. */
export const CreateBatchCorrectionRequestSchema = z
  .strictObject({
    lotId: z.uuid().meta({ description: 'The lot as received, with the mistyped batch number or expiry.' }),
    batchNo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(BATCH_NO_PATTERN, 'Letters, digits and / . _ - only, up to 40')
      .meta({ description: 'The batch number as printed on the pack.' }),
    expiry: z
      .string()
      .transform((text, ctx) => {
        const expiry = parseExpiry(text);
        if (!expiry) ctx.addIssue({ code: 'custom', message: 'A date (2027-03-15) or a month (03/2027)' });
        return expiry ?? z.NEVER;
      })
      .meta({ description: 'As printed: 2027-03-15, 15/03/2027, or a month, 03/2027 (its last day).' }),
    reason: z.string().trim().min(3).max(500),
  })
  .meta({ id: 'CreateBatchCorrectionRequest' });
export type CreateBatchCorrectionRequest = z.output<typeof CreateBatchCorrectionRequestSchema>;
export type CreateBatchCorrectionBody = z.input<typeof CreateBatchCorrectionRequestSchema>;

export const BatchCorrectionParamsSchema = z.object({ id: z.uuid() });

const CorrectedLotSchema = z.object({
  lotId: z.uuid(),
  batch: z.object({
    id: z.uuid(),
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
  }),
});

export const BatchCorrectionSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    businessDate: z.iso.date(),
    product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
    from: CorrectedLotSchema.meta({ description: 'The lot with the mistyped batch: what was left of it moved.' }),
    to: CorrectedLotSchema.meta({ description: 'The new lot, of the corrected batch.' }),
    document: z
      .object({ type: z.enum(['GRN', 'OPN']), id: z.uuid(), number: z.string() })
      .meta({ description: 'The goods receipt or opening stock both lots came on.' }),
    baseQuantity: z.number().int().meta({ description: 'What moved, in base units, across every location.' }),
    reason: z.string(),
    createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'BatchCorrection' });
export type BatchCorrection = z.output<typeof BatchCorrectionSchema>;
