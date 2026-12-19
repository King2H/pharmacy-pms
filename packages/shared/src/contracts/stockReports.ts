import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { DocumentRefSchema } from './batches.js';
import { PNL_SCOPES, reportPeriod, withinReportPeriod } from './profitAndLoss.js';
import { LocationSummarySchema } from './stock.js';

/**
 * Stock movement history and slow-moving stock (#137, FR-RPT-2), read from the stock ledger (ADR-0004, ADR-0016):
 * nothing is stored. Quantities are whole base units.
 */

const NamedRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });
const ProductRefSchema = z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() });
const LotRefSchema = z.object({
  id: z.uuid(),
  batchNo: z.string(),
  expiryDate: z.iso.date(),
  expiryPrecision: z.enum(EXPIRY_PRECISIONS),
});
const value = z.string().meta({ description: 'At cost, to 4 decimals; null without costs.view.' });

/** The most movements one history returns; the balances stay exact past it. */
export const MAX_MOVEMENT_ROWS = 5000;

/** `GET /stock-movements`. */
export const StockMovementsQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    productId: z.uuid(),
    lotId: z.uuid().optional().meta({ description: 'Only this lot of the product.' }),
    locationId: z.uuid().optional().meta({ description: 'Only this location.' }),
  }),
).meta({ id: 'StockMovementsQuery' });
export type StockMovementsQuery = z.infer<typeof StockMovementsQuerySchema>;

export const StockMovementRowSchema = z.object({
  id: z.uuid(),
  businessDate: z.iso.date(),
  at: z.iso.datetime({ offset: true }),
  movementType: z.string(),
  document: DocumentRefSchema,
  branchCode: z.string(),
  location: LocationSummarySchema,
  lot: LotRefSchema,
  quantityIn: z.number().int().meta({ description: 'Base units in; 0 for a movement out.' }),
  quantityOut: z.number().int().meta({ description: 'Base units out, as a positive number; 0 for one in.' }),
  balance: z.number().int().meta({ description: 'The running balance after this movement.' }),
  unitCost: z.string().nullable().meta({ description: "The lot's cost of a base unit; null without costs.view." }),
  value: value.nullable().meta({ description: 'Quantity times cost, in above zero; null without costs.view.' }),
});
export type StockMovementRow = z.infer<typeof StockMovementRowSchema>;

export const StockMovementsSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    scope: z.enum(PNL_SCOPES),
    branch: NamedRefSchema.nullable().meta({ description: 'The branch reported; null for every branch.' }),
    product: ProductRefSchema,
    lot: LotRefSchema.nullable(),
    location: LocationSummarySchema.nullable(),
    costsShown: z.boolean(),
    opening: z.number().int().meta({ description: 'The balance at the start of the first day.' }),
    totalIn: z.number().int(),
    totalOut: z.number().int(),
    closing: z.number().int().meta({ description: 'The balance at the close of the last day: opening + in − out.' }),
    rows: z.array(StockMovementRowSchema).meta({ description: 'Oldest first.' }),
    truncated: z.boolean().meta({
      description: `More than ${MAX_MOVEMENT_ROWS} movements: only the first are listed; the totals count them all.`,
    }),
  })
  .meta({ id: 'StockMovements' });
export type StockMovements = z.infer<typeof StockMovementsSchema>;

export const SLOW_STOCK_REASONS = ['no_sale', 'low_sales'] as const;
export type SlowStockReason = (typeof SLOW_STOCK_REASONS)[number];

/** `GET /slow-stock`: what is held at the close of `to` (today at the latest), with the sales of the period. */
export const SlowStockQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    days: z.coerce
      .number()
      .int()
      .min(1)
      .max(1095)
      .optional()
      .meta({ description: 'Days without a sale; left out: the setting reports.slow_stock_days.' }),
  }),
).meta({ id: 'SlowStockQuery' });
export type SlowStockQuery = z.infer<typeof SlowStockQuerySchema>;

export const SlowStockRowSchema = z.object({
  product: ProductRefSchema,
  category: NamedRefSchema,
  reasons: z.array(z.enum(SLOW_STOCK_REASONS)).min(1),
  quantity: z.number().int().meta({ description: 'Base units held at the close of the period, every location.' }),
  value: value.nullable(),
  lastSaleDate: z.iso.date().nullable().meta({ description: 'Its last sale up to the end of the period, not voided.' }),
  daysWithoutSale: z.number().int().meta({
    description: 'Days from its last sale, or from when it first came in if it never sold, to the end of the period.',
  }),
  soldInPeriod: z.number().int().meta({ description: 'Base units sold in the period, less voids and returns.' }),
  daysOfCover: z.number().int().nullable().meta({
    description: 'How many days what is held lasts at the period’s rate of sale; null when nothing sold.',
  }),
  nearestExpiry: z.object({ date: z.iso.date(), precision: z.enum(EXPIRY_PRECISIONS) }),
});
export type SlowStockRow = z.infer<typeof SlowStockRowSchema>;

export const SlowStockSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    scope: z.enum(PNL_SCOPES),
    branch: NamedRefSchema.nullable(),
    days: z.number().int(),
    salesShare: z.number().int().nullable().meta({ description: 'The setting reports.slow_stock_sales_share.' }),
    costsShown: z.boolean(),
    rows: z.array(SlowStockRowSchema).meta({ description: 'The nearest expiry first, then the most held.' }),
    totals: z.object({ products: z.number().int(), quantity: z.number().int(), value: value.nullable() }),
  })
  .meta({ id: 'SlowStock' });
export type SlowStock = z.infer<typeof SlowStockSchema>;
