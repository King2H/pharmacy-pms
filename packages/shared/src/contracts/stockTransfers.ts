import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { MAX_QUANTITY } from '../quantity.js';
import { LocationKindSchema } from './organization.js';
import { BATCH_STATUSES } from './stock.js';

/**
 * Stock transfers between the locations of a branch (#63, FR-INV-3): Store ↔ Dispensary ↔ Quarantine. A draft
 * names the lots and quantities; posting moves them in one transaction and never changes afterwards. A lot keeps
 * its cost and expiry: only its location changes.
 */

export const STOCK_TRANSFER_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export type StockTransferStatus = (typeof STOCK_TRANSFER_STATUSES)[number];

export const MAX_STOCK_TRANSFER_LINES = 200;

export const StockTransferLineInputSchema = z.object({
  lotId: z.uuid(),
  productUnitId: z.uuid().meta({ description: 'The unit the quantity is counted in (a box, a strip, a tablet).' }),
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
});

/** `POST /stock-transfers`: a new draft. `PUT /stock-transfers/{id}` replaces a draft as a whole. */
export const SaveStockTransferRequestSchema = z
  .object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    notes: z
      .string()
      .trim()
      .max(500)
      .transform((value) => value || null)
      .nullable()
      .default(null),
    lines: z.array(StockTransferLineInputSchema).max(MAX_STOCK_TRANSFER_LINES),
  })
  .superRefine((transfer, ctx) => {
    if (transfer.fromLocationId === transfer.toLocationId) {
      ctx.addIssue({ code: 'custom', path: ['toLocationId'], message: 'Choose another location to move it to' });
    }
    const seen = new Set<string>();
    transfer.lines.forEach((line, index) => {
      if (seen.has(line.lotId)) {
        ctx.addIssue({ code: 'custom', path: ['lines', index, 'lotId'], message: 'This lot is on another line' });
      }
      seen.add(line.lotId);
    });
  });
export type SaveStockTransferRequest = z.output<typeof SaveStockTransferRequestSchema>;
export type SaveStockTransferBody = z.input<typeof SaveStockTransferRequestSchema>;

export const CancelStockTransferRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });
export type CancelStockTransferRequest = z.output<typeof CancelStockTransferRequestSchema>;

export const StockTransferQuerySchema = z.object({
  status: z.enum([...STOCK_TRANSFER_STATUSES, 'all']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockTransferQuery = z.output<typeof StockTransferQuerySchema>;

const TransferLocationSchema = z.object({
  id: z.uuid(),
  nameEn: z.string(),
  nameAm: z.string(),
  kind: LocationKindSchema,
});

export const StockTransferLineSchema = z
  .object({
    lineNo: z.number().int(),
    lot: z.object({
      id: z.uuid(),
      batchNo: z.string(),
      expiryDate: z.string(),
      expiryPrecision: z.enum(EXPIRY_PRECISIONS),
      batchStatus: z.enum(BATCH_STATUSES),
    }),
    product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
    unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
    quantity: z.number().int(),
    baseQuantity: z.number().int(),
    available: z
      .number()
      .int()
      .meta({ description: 'Base units of the lot at the source location now (what a draft can still move).' }),
  })
  .meta({ id: 'StockTransferLine' });
export type StockTransferLine = z.output<typeof StockTransferLineSchema>;

export const StockTransferSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    status: z.enum(STOCK_TRANSFER_STATUSES),
    from: TransferLocationSchema,
    to: TransferLocationSchema,
    lines: z.number().int(),
    createdAt: z.string(),
    postedDate: z.string().nullable(),
  })
  .meta({ id: 'StockTransferSummary' });
export type StockTransferSummary = z.output<typeof StockTransferSummarySchema>;

export const StockTransferSchema = StockTransferSummarySchema.omit({ lines: true })
  .extend({
    notes: z.string().nullable(),
    lines: z.array(StockTransferLineSchema),
    createdBy: z.string().nullable(),
    postedBy: z.string().nullable(),
    postedAt: z.string().nullable(),
    cancelReason: z.string().nullable(),
    cancelledAt: z.string().nullable(),
  })
  .meta({ id: 'StockTransfer' });
export type StockTransfer = z.output<typeof StockTransferSchema>;

export const StockTransferListResponseSchema = z
  .object({ transfers: z.array(StockTransferSummarySchema), total: z.number().int() })
  .meta({ id: 'StockTransferList' });
export type StockTransferListResponse = z.output<typeof StockTransferListResponseSchema>;
