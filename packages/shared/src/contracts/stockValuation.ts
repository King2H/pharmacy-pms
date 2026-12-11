import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { BatchSummarySchema } from './batches.js';
import { LocationSummarySchema, LOT_SOURCES } from './stock.js';

/**
 * Stock valuation at cost (#69, FR-INV-7, Phase 1 §8.4): what the signed-in branch's stock is worth at the cost of
 * each lot, today or at the close of a past business date, rebuilt from the ledger. A lot has one cost for life, so
 * a lot's value is its quantity times that cost; every other figure is a sum of lots.
 */

export const VALUATION_GROUPINGS = ['lot', 'location', 'product', 'category'] as const;
export type ValuationGrouping = (typeof VALUATION_GROUPINGS)[number];

/** `GET /stock-valuation`. */
export const StockValuationQuerySchema = z.object({
  asOf: z.iso
    .date()
    .optional()
    .meta({ description: 'At the close of this business date (not after today); left out: now.' }),
  groupBy: z.enum(VALUATION_GROUPINGS).default('product'),
  locationId: z.uuid().optional().meta({ description: 'Only stock at this location.' }),
  categoryId: z.uuid().optional().meta({ description: "Only this category's products." }),
});
export type StockValuationQuery = z.output<typeof StockValuationQuerySchema>;

const CategoryRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });

export const ValuationRowSchema = z
  .object({
    product: BatchSummarySchema.shape.product
      .nullable()
      .meta({ description: 'By lot or product; null when grouped by location or category.' }),
    category: CategoryRefSchema.nullable().meta({ description: 'By lot, product or category.' }),
    location: LocationSummarySchema.nullable().meta({ description: 'By lot or location.' }),
    lot: z
      .object({
        id: z.uuid(),
        batchId: z.uuid(),
        batchNo: z.string(),
        expiryDate: z.iso.date(),
        expiryPrecision: z.enum(EXPIRY_PRECISIONS),
        source: z.enum(LOT_SOURCES),
        unitCost: z.string().meta({ description: 'Cost of one base unit.' }),
      })
      .nullable()
      .meta({ description: 'By lot only.' }),
    lots: z.number().int().meta({ description: 'Lots with stock in this row (lot × location).' }),
    quantity: z.number().int().meta({ description: 'Base units.' }),
    value: z.string().meta({ description: 'At cost, to 4 decimals.' }),
  })
  .meta({ id: 'ValuationRow' });
export type ValuationRow = z.output<typeof ValuationRowSchema>;

export const StockValuationResponseSchema = z
  .object({
    asOf: z.iso.date().meta({ description: 'The business date valued; today when none was asked for.' }),
    groupBy: z.enum(VALUATION_GROUPINGS),
    rows: z.array(ValuationRowSchema).meta({ description: 'Only rows with stock; the most valuable first.' }),
    total: z.object({ lots: z.number().int(), quantity: z.number().int(), value: z.string() }),
  })
  .meta({ id: 'StockValuation' });
export type StockValuationResponse = z.output<typeof StockValuationResponseSchema>;
