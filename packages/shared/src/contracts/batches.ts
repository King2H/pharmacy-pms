import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { BATCH_NO_PATTERN, BATCH_STATUSES, LocationSummarySchema, LOT_SOURCES } from './stock.js';

/**
 * Batch status and recalls (#64, FR-BAT-3, FR-BAT-5, Phase 1 §5.5). A batch is blocked or unblocked with a reason
 * and reference; a recall names a product's batch numbers, recalls every batch at once and moves the branch's stock
 * of them to Quarantine. Every change is kept (`batch_block`). The batch page is also the recall trace report: where
 * the batch came from and where it went.
 */

export const BATCH_ACTIONS = ['block', 'unblock', 'recall'] as const;
export type BatchAction = (typeof BATCH_ACTIONS)[number];
export const MAX_RECALL_BATCHES = 50;

const reason = z.string().trim().min(1).max(500);
const reference = z.string().trim().max(100);

export const BatchStatusChangeRequestSchema = z.object({
  reason,
  reference: reference.optional().transform((value) => value || null),
});
export type BatchStatusChangeRequest = z.output<typeof BatchStatusChangeRequestSchema>;
export type BatchStatusChangeBody = z.input<typeof BatchStatusChangeRequestSchema>;

export const CreateRecallRequestSchema = z
  .object({
    productId: z.uuid(),
    batchNos: z
      .array(z.string().trim().toUpperCase().regex(BATCH_NO_PATTERN, 'Letters, digits and / . _ - only, up to 40'))
      .min(1)
      .max(MAX_RECALL_BATCHES),
    reference: reference.min(1).meta({ description: "The authority's or manufacturer's recall reference." }),
    reason,
  })
  .superRefine((recall, ctx) => {
    const seen = new Set<string>();
    recall.batchNos.forEach((batchNo, index) => {
      if (seen.has(batchNo)) {
        ctx.addIssue({ code: 'custom', path: ['batchNos', index], message: 'This batch number is already listed' });
      }
      seen.add(batchNo);
    });
  });
export type CreateRecallRequest = z.output<typeof CreateRecallRequestSchema>;
export type CreateRecallBody = z.input<typeof CreateRecallRequestSchema>;

export const BatchQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum([...BATCH_STATUSES, 'all']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type BatchQuery = z.output<typeof BatchQuerySchema>;

const ProductRefSchema = z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() });

export const BatchSummarySchema = z
  .object({
    id: z.uuid(),
    product: ProductRefSchema,
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    status: z.enum(BATCH_STATUSES),
    onHand: z.number().int().meta({ description: 'Base units at the signed-in branch, every location.' }),
  })
  .meta({ id: 'BatchSummary' });
export type BatchSummary = z.output<typeof BatchSummarySchema>;

export const BatchListResponseSchema = z
  .object({ batches: z.array(BatchSummarySchema), total: z.number().int() })
  .meta({ id: 'BatchListResponse' });
export type BatchListResponse = z.output<typeof BatchListResponseSchema>;

export const DocumentRefSchema = z
  .object({
    type: z.string().meta({ description: 'Document type (GRN, OPN, TRF, RCL…).' }),
    id: z.uuid(),
    number: z.string().nullable(),
    party: z.string().nullable().meta({ description: 'Who it was with, such as the supplier of a receipt.' }),
  })
  .meta({ id: 'DocumentRef' });
export type DocumentRef = z.output<typeof DocumentRefSchema>;

export const BatchEventSchema = z.object({
  action: z.enum(BATCH_ACTIONS),
  reason: z.string(),
  reference: z.string().nullable(),
  recall: z.object({ id: z.uuid(), number: z.string() }).nullable(),
  by: z.string().nullable(),
  at: z.iso.datetime({ offset: true }),
});

export const BatchSchema = BatchSummarySchema.omit({ onHand: true })
  .extend({
    mfgDate: z.iso.date().nullable(),
    onHand: z.number().int(),
    history: z.array(BatchEventSchema).meta({ description: 'Blocks, unblocks and recalls, oldest first.' }),
    lots: z
      .array(
        z.object({
          lotId: z.uuid(),
          source: z.enum(LOT_SOURCES),
          receivedAt: z.iso.datetime({ offset: true }),
          document: DocumentRefSchema,
          onHand: z.number().int(),
        }),
      )
      .meta({ description: 'Where the batch came from: its lots at the signed-in branch.' }),
    stock: z
      .array(z.object({ lotId: z.uuid(), location: LocationSummarySchema, quantity: z.number().int() }))
      .meta({ description: 'Where it is now.' }),
    movements: z
      .array(
        z.object({
          lotId: z.uuid(),
          businessDate: z.iso.date(),
          at: z.iso.datetime({ offset: true }),
          movementType: z.string(),
          location: LocationSummarySchema,
          quantity: z.number().int().meta({ description: 'Base units: in above zero, out below.' }),
          document: DocumentRefSchema,
        }),
      )
      .meta({ description: 'Where it went: every movement at the signed-in branch, oldest first.' }),
  })
  .meta({ id: 'Batch' });
export type Batch = z.output<typeof BatchSchema>;

export const RecallSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    product: ProductRefSchema,
    reference: z.string(),
    reason: z.string(),
    createdAt: z.iso.datetime({ offset: true }),
    createdBy: z.string().nullable(),
    batches: z.array(
      z.object({
        id: z.uuid(),
        batchNo: z.string(),
        expiryDate: z.iso.date(),
        expiryPrecision: z.enum(EXPIRY_PRECISIONS),
      }),
    ),
    moved: z
      .array(
        z.object({
          lotId: z.uuid(),
          batchNo: z.string(),
          from: LocationSummarySchema,
          to: LocationSummarySchema,
          quantity: z.number().int(),
        }),
      )
      .meta({ description: 'What the recall moved to Quarantine at its branch.' }),
  })
  .meta({ id: 'Recall' });
export type Recall = z.output<typeof RecallSchema>;

export const RecallSummarySchema = RecallSchema.pick({
  id: true,
  number: true,
  product: true,
  reference: true,
  createdAt: true,
})
  .extend({ batches: z.number().int() })
  .meta({ id: 'RecallSummary' });
export type RecallSummary = z.output<typeof RecallSummarySchema>;

export const RecallQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type RecallQuery = z.output<typeof RecallQuerySchema>;

export const RecallListResponseSchema = z
  .object({ recalls: z.array(RecallSummarySchema), total: z.number().int() })
  .meta({ id: 'RecallListResponse' });
export type RecallListResponse = z.output<typeof RecallListResponseSchema>;
