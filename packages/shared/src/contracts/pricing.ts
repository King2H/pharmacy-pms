import { z } from 'zod';
import { isIsoDate } from '../dates.js';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { MAX_QUANTITY } from '../quantity.js';

/**
 * Selling prices, markup caps (#40, FR-PRD-5, R11) and stock levels (FR-PRD-6). Amounts are decimal strings
 * with up to 2 decimals; percentages likewise.
 */

export const PRICE_STATUSES = ['current', 'scheduled', 'past', 'cancelled'] as const;
export type PriceStatus = (typeof PRICE_STATUSES)[number];

export const PriceEntrySchema = z
  .object({
    id: z.uuid(),
    unitId: z.uuid(),
    price: z.string(),
    effectiveFrom: z.string().meta({ description: 'When the price starts (ISO 8601 instant).' }),
    status: z.enum(PRICE_STATUSES),
    setBy: z.string().nullable().meta({ description: 'Full name of the user who set it.' }),
    setAt: z.string(),
    cancelledBy: z.string().nullable(),
    cancelledAt: z.string().nullable(),
  })
  .meta({ id: 'PriceEntry' });
export type PriceEntry = z.output<typeof PriceEntrySchema>;

export const ProductPricesResponseSchema = z
  .object({
    prices: z.array(PriceEntrySchema).meta({ description: 'Every price of every unit, newest start first.' }),
    markupCapPercent: z
      .string()
      .nullable()
      .meta({ description: "The product category's maximum markup over cost, if it has one." }),
  })
  .meta({ id: 'ProductPrices' });
export type ProductPricesResponse = z.output<typeof ProductPricesResponseSchema>;

const positiveAmount = z
  .string()
  .regex(AMOUNT_PATTERN, 'Write the amount in birr with up to 2 decimals, e.g. 45.50')
  .refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), 'The price must be more than zero');

export const SetPriceRequestSchema = z
  .object({
    price: positiveAmount,
    effectiveFrom: z.string().refine(isIsoDate, 'Write the date as YYYY-MM-DD').nullable().default(null).meta({
      description:
        'The business date the price starts, today or later. Null or today: at once. A later date: at the start of that day.',
    }),
  })
  .meta({ id: 'SetPriceRequest' });
export type SetPriceRequest = z.input<typeof SetPriceRequestSchema>;

export const MarkupCheckSchema = z
  .object({
    status: z.enum(['no_cap', 'no_cost', 'within_cap', 'above_cap']),
    capPercent: z.string().optional(),
    markupPercent: z.string().optional(),
    maxPrice: z.string().optional(),
  })
  .meta({
    id: 'MarkupCheck',
    description: 'The price against its category cap; above_cap is saved only when the setting allows it (warn).',
  });

export const SetPriceResponseSchema = z
  .object({ price: PriceEntrySchema, markup: MarkupCheckSchema })
  .meta({ id: 'SetPriceResponse' });
export type SetPriceResponse = z.output<typeof SetPriceResponseSchema>;

export const ProductUnitPriceParamsSchema = z.object({ id: z.uuid(), unitId: z.uuid() });
export const ProductPriceParamsSchema = z.object({ id: z.uuid(), priceId: z.uuid() });

const percent = z
  .string()
  .regex(/^\d{1,5}(\.\d{1,2})?$/, 'Write a percentage with up to 2 decimals, e.g. 25 or 33.5')
  .refine((value) => Number(value) <= 10000, 'At most 10000%');

export const MarkupCapSchema = z
  .object({
    categoryId: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string(),
    isActive: z.boolean(),
    maxMarkupPercent: z.string().nullable(),
  })
  .meta({ id: 'MarkupCap' });
export type MarkupCap = z.output<typeof MarkupCapSchema>;

export const MarkupCapListResponseSchema = z
  .object({ mode: z.enum(['warn', 'block']), caps: z.array(MarkupCapSchema) })
  .meta({ id: 'MarkupCapList', description: 'Every product category with its cap, and what a price above it does.' });
export type MarkupCapListResponse = z.output<typeof MarkupCapListResponseSchema>;

export const CategoryParamsSchema = z.object({ categoryId: z.uuid() });

export const SetMarkupCapRequestSchema = z
  .object({ maxMarkupPercent: percent.nullable().meta({ description: 'Null removes the cap.' }) })
  .meta({ id: 'SetMarkupCapRequest' });
export type SetMarkupCapRequest = z.input<typeof SetMarkupCapRequestSchema>;

const baseUnits = z.number().int().min(0).max(MAX_QUANTITY);

export const StockLevelSchema = z
  .object({
    minStock: baseUnits.meta({ description: 'Below this the product is short (base units).' }),
    reorderLevel: baseUnits.meta({ description: 'At or below this it is time to reorder (base units).' }),
    reorderQty: z.number().int().nullable().meta({ description: 'How much to order then (base units), if fixed.' }),
  })
  .meta({ id: 'StockLevel' });
export type StockLevel = z.output<typeof StockLevelSchema>;

export const StockLevelResponseSchema = z
  .object({ branchId: z.uuid(), level: StockLevelSchema.nullable() })
  .meta({ id: 'StockLevelAtBranch', description: "The signed-in branch's levels; null when none are set." });
export type StockLevelResponse = z.output<typeof StockLevelResponseSchema>;

export const SetStockLevelRequestSchema = z
  .object({
    minStock: baseUnits,
    reorderLevel: baseUnits,
    reorderQty: z.number().int().min(1).max(MAX_QUANTITY).nullable().default(null),
  })
  .refine((level) => level.reorderLevel >= level.minStock, {
    path: ['reorderLevel'],
    message: 'The reorder level is at least the minimum stock',
  })
  .meta({ id: 'SetStockLevelRequest' });
export type SetStockLevelRequest = z.input<typeof SetStockLevelRequestSchema>;
