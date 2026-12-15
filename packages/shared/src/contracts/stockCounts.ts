import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { MAX_QUANTITY } from '../quantity.js';
import { BATCH_STATUSES, LocationSummarySchema } from './stock.js';

/**
 * Stock counts (#66, FR-INV-5, Phase 1 §5.7). A count covers one location or all, and every product, a category or
 * chosen products: a full count, or a cycle count. Counting does not stop selling; each line keeps when it was
 * counted and posting reconciles the movements since. Counts are blind: the expected quantity is shown only once
 * counting is finished, to reviewers. Someone with `inventory.adjust_approve` who counted none of it posts it.
 */

export const STOCK_COUNT_STATUSES = ['open', 'submitted', 'posted', 'cancelled'] as const;
export type StockCountStatus = (typeof STOCK_COUNT_STATUSES)[number];

export const MAX_COUNT_PRODUCTS = 500;
export const MAX_COUNT_LINES_PER_SAVE = 200;

const uniqueIds = z
  .array(z.uuid())
  .max(MAX_COUNT_PRODUCTS)
  .refine((ids) => new Set(ids).size === ids.length, 'List each product once');

/** `POST /stock-counts`: what to count. The lots the branch holds in that scope become its lines. */
export const CreateStockCountRequestSchema = z
  .object({
    locationId: z.uuid().nullable().default(null).meta({ description: 'One location; null: every location.' }),
    categoryId: z.uuid().nullable().default(null).meta({ description: "Only this category's products." }),
    productIds: uniqueIds.default([]).meta({ description: 'Only these products (a cycle count).' }),
    note: z
      .string()
      .trim()
      .max(500)
      .transform((value) => value || null)
      .nullable()
      .default(null),
  })
  .refine((count) => count.categoryId === null || count.productIds.length === 0, {
    path: ['productIds'],
    message: 'Choose a category or products, not both',
  });
export type CreateStockCountRequest = z.output<typeof CreateStockCountRequestSchema>;
export type CreateStockCountBody = z.input<typeof CreateStockCountRequestSchema>;

/** One lot counted at one location, in a unit of its product (boxes and loose tablets alike end as base units). */
export const CountEntrySchema = z.object({
  lotId: z.uuid(),
  locationId: z.uuid(),
  productUnitId: z.uuid(),
  quantity: z.number().int().min(0).max(MAX_QUANTITY),
});

/**
 * `PUT /stock-counts/{id}/lines`: counts found, while the count is open. A lot already counted is counted again (the
 * last count stands); a lot of the scope the count did not list yet is added.
 */
export const RecordStockCountRequestSchema = z
  .object({ lines: z.array(CountEntrySchema).min(1).max(MAX_COUNT_LINES_PER_SAVE) })
  .superRefine((body, ctx) => {
    const seen = new Set<string>();
    body.lines.forEach((line, index) => {
      const key = `${line.lotId}|${line.locationId}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'lotId'],
          message: 'This lot and location is on another line',
        });
      }
      seen.add(key);
    });
  });
export type RecordStockCountRequest = z.output<typeof RecordStockCountRequestSchema>;

/** Sending a count back for a recount, or cancelling it: why. */
export const StockCountReasonRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });
export type StockCountReasonRequest = z.output<typeof StockCountReasonRequestSchema>;

export const StockCountQuerySchema = z.object({
  status: z.enum([...STOCK_COUNT_STATUSES, 'all']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockCountQuery = z.output<typeof StockCountQuerySchema>;

export const STOCK_COUNT_LINE_FILTERS = ['all', 'uncounted', 'counted', 'variance'] as const;

export const StockCountLineQuerySchema = z.object({
  search: z.string().trim().max(100).optional().meta({ description: 'Product name or code, or batch number.' }),
  productId: z.uuid().optional().meta({ description: 'One product (a scanned barcode).' }),
  locationId: z.uuid().optional(),
  controlled: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .meta({ description: 'true: only controlled medicines, the lines a pharmacist signs off (#114).' }),
  show: z
    .enum(STOCK_COUNT_LINE_FILTERS)
    .default('all')
    .meta({ description: '`variance` only for those who may see expected quantities.' }),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
});
export type StockCountLineQuery = z.output<typeof StockCountLineQuerySchema>;

const PersonTimeSchema = z.object({ name: z.string().nullable(), at: z.string() }).nullable();

export const StockCountSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    status: z.enum(STOCK_COUNT_STATUSES),
    kind: z.enum(['full', 'cycle']).meta({ description: 'Full: every product at every location.' }),
    location: LocationSummarySchema.nullable(),
    category: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string() }).nullable(),
    products: z.number().int().meta({ description: 'How many products were chosen (0: the whole scope).' }),
    lines: z.number().int(),
    counted: z.number().int(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    postedDate: z.iso.date().nullable(),
  })
  .meta({ id: 'StockCountSummary' });
export type StockCountSummary = z.output<typeof StockCountSummarySchema>;

export const StockCountSchema = StockCountSummarySchema.extend({
  note: z.string().nullable(),
  chosenProducts: z.array(z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() })),
  submitted: PersonTimeSchema,
  reopenReason: z.string().nullable().meta({ description: 'Why it was last sent back for a recount.' }),
  posted: PersonTimeSchema,
  cancelled: PersonTimeSchema,
  cancelReason: z.string().nullable(),
  counters: z.array(z.string()).meta({ description: 'Who counted its lines.' }),
  review: z
    .object({
      variances: z.number().int().meta({ description: 'Lines whose count differs from the ledger.' }),
      unitsIn: z.number().int(),
      unitsOut: z.number().int(),
      valueIn: z.string().nullable().meta({ description: 'At lot cost; null without costs.view.' }),
      valueOut: z.string().nullable(),
    })
    .nullable()
    .meta({ description: 'Once counting is finished, for reviewers (inventory.adjust_approve, reports.stock).' }),
  controlled: z
    .object({
      lines: z.number().int().meta({ description: 'Lines of controlled medicines.' }),
      variances: z
        .number()
        .int()
        .nullable()
        .meta({ description: 'Controlled lines that differ from the ledger; null while blind.' }),
      signOff: z
        .object({ by: z.string().nullable(), at: z.string(), note: z.string().nullable() })
        .nullable()
        .meta({ description: "The pharmacist's sign-off, needed before posting (R4)." }),
    })
    .meta({
      description: 'Controlled medicines in the count (#114): a pharmacist signs them off before it is posted.',
    }),
}).meta({ id: 'StockCount' });
export type StockCount = z.output<typeof StockCountSchema>;

export const StockCountListResponseSchema = z
  .object({ counts: z.array(StockCountSummarySchema), total: z.number().int() })
  .meta({ id: 'StockCountList' });
export type StockCountListResponse = z.output<typeof StockCountListResponseSchema>;

export const StockCountLineSchema = z
  .object({
    id: z.uuid(),
    lot: z.object({
      id: z.uuid(),
      batchNo: z.string(),
      expiryDate: z.iso.date(),
      expiryPrecision: z.enum(EXPIRY_PRECISIONS),
      batchStatus: z.enum(BATCH_STATUSES),
    }),
    product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
    location: LocationSummarySchema,
    countedQty: z.number().int().nullable().meta({ description: 'Base units; null: not counted yet.' }),
    countedBy: z.string().nullable(),
    countedAt: z.string().nullable(),
    expectedQty: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'What the ledger held when it was counted; null while blind.' }),
    variance: z.number().int().nullable(),
    unitCost: z.string().nullable(),
    varianceValue: z.string().nullable().meta({ description: 'variance × unit cost; null without costs.view.' }),
  })
  .meta({ id: 'StockCountLine' });
export type StockCountLine = z.output<typeof StockCountLineSchema>;

export const StockCountLineListResponseSchema = z
  .object({ lines: z.array(StockCountLineSchema), total: z.number().int() })
  .meta({ id: 'StockCountLineList' });
export type StockCountLineListResponse = z.output<typeof StockCountLineListResponseSchema>;
