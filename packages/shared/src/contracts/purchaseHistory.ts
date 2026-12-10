import { z } from 'zod';
import { isIsoDate } from '../dates.js';

/**
 * Purchase history and last cost (#55, FR-PUR-6): what the branch bought, from whom, at what cost, taken from posted
 * goods receipts. A cost per base unit is what the lot was given (bonus spread over it when it dilutes the cost).
 */

const isoDate = z.string().refine(isIsoDate, 'Write the date as YYYY-MM-DD');

export const PurchaseHistoryQuerySchema = z
  .object({
    productId: z.uuid().optional(),
    supplierId: z.uuid().optional(),
    from: isoDate.optional().meta({ description: 'First posting date, inclusive.' }),
    to: isoDate.optional().meta({ description: 'Last posting date, inclusive.' }),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    message: 'The end date is on or after the start date',
  });
export type PurchaseHistoryQuery = z.output<typeof PurchaseHistoryQuerySchema>;

export const PurchaseHistoryLineSchema = z
  .object({
    receiptId: z.uuid(),
    receiptNumber: z.string(),
    postedDate: z.string(),
    supplier: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
    unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
    batchNo: z.string(),
    expiryDate: z.string(),
    paidQty: z.number().int(),
    bonusQty: z.number().int(),
    unitCost: z.string().meta({ description: 'Invoiced cost of one paid unit received.' }),
    lineTotal: z.string(),
    baseUnitCost: z
      .string()
      .meta({ description: 'Cost of one base unit of the paid lot, bonus included if it dilutes.' }),
  })
  .meta({ id: 'PurchaseHistoryLine' });
export type PurchaseHistoryLine = z.output<typeof PurchaseHistoryLineSchema>;

export const PurchaseHistoryResponseSchema = z
  .object({
    lines: z.array(PurchaseHistoryLineSchema).meta({ description: 'Newest posting first.' }),
    total: z.number().int(),
    paidTotal: z.string().meta({ description: 'Sum of the line totals of every matching line, not just this page.' }),
  })
  .meta({ id: 'PurchaseHistory' });
export type PurchaseHistoryResponse = z.output<typeof PurchaseHistoryResponseSchema>;

/** How many receipts the cost trend goes back. */
export const COST_TREND_LENGTH = 12;

export const CostPointSchema = z
  .object({
    receiptId: z.uuid(),
    receiptNumber: z.string(),
    postedDate: z.string(),
    supplier: z.object({ id: z.uuid(), name: z.string() }),
    baseUnitCost: z.string(),
    changePercent: z.string().nullable().meta({ description: 'Against the receipt before it; null for the first.' }),
  })
  .meta({ id: 'CostPoint' });
export type CostPoint = z.output<typeof CostPointSchema>;

export const ProductPurchaseCostsSchema = z
  .object({
    productId: z.uuid(),
    lastCost: CostPointSchema.nullable().meta({ description: "The branch's last paid purchase; null if none." }),
    lowest: z.string().nullable(),
    highest: z.string().nullable(),
    trend: z.array(CostPointSchema).meta({ description: `Up to ${COST_TREND_LENGTH} paid receipts, newest first.` }),
  })
  .meta({ id: 'ProductPurchaseCosts' });
export type ProductPurchaseCosts = z.output<typeof ProductPurchaseCostsSchema>;
