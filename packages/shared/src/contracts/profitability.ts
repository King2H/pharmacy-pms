import { z } from 'zod';
import { PNL_SCOPES, reportPeriod, withinReportPeriod } from './profitAndLoss.js';

// Profitability (#136, FR-RPT-6, G12): gross margin by product, category or day, at each lot's own cost.

const day = z.iso.date();
const amount = z.string().meta({ description: 'Birr, two decimals, before VAT.' });

export const PROFIT_GROUPINGS = ['product', 'category', 'day'] as const;
export type ProfitGrouping = (typeof PROFIT_GROUPINGS)[number];

/** `GET /reports/profitability`. */
export const ProfitabilityQuerySchema = withinReportPeriod(
  z.object({ ...reportPeriod, groupBy: z.enum(PROFIT_GROUPINGS).default('product') }),
).meta({ id: 'ProfitabilityQuery' });
export type ProfitabilityQuery = z.infer<typeof ProfitabilityQuerySchema>;

const figures = {
  netSales: amount.meta({ description: 'Sales less returns, before VAT; voided sales left out.' }),
  costOfSales: amount.meta({ description: 'Lot cost of what was sold, less what restocked returns took back.' }),
  grossProfit: amount,
  marginPercent: z
    .string()
    .nullable()
    .meta({ description: 'Gross profit over net sales, one decimal; null when net sales are zero.' }),
};

const NamedRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });

export const ProfitabilityRowSchema = z.object({
  key: z.string().meta({ description: 'The product or category id, or the day; "none" for no category.' }),
  label: z.string(),
  labelAm: z.string().nullable(),
  detail: z.string().nullable().meta({ description: "The product's or category's code." }),
  ...figures,
});
export type ProfitabilityRow = z.infer<typeof ProfitabilityRowSchema>;

export const ProfitabilitySchema = z
  .object({
    from: day,
    to: day,
    scope: z.enum(PNL_SCOPES),
    groupBy: z.enum(PROFIT_GROUPINGS),
    branch: NamedRefSchema.nullable(),
    rows: z.array(ProfitabilityRowSchema).meta({ description: 'Lowest gross profit first.' }),
    totals: z.object({
      ...figures,
      rounding: amount.meta({ description: 'Cash rounding on sales less that on returns, in no row.' }),
      netSales: amount.meta({ description: "The rows with rounding: the P&L's net sales before VAT." }),
    }),
  })
  .meta({ id: 'Profitability' });
export type Profitability = z.infer<typeof ProfitabilitySchema>;

/** `GET /reports/profitability/documents`: the sales and returns behind one row. */
export const ProfitabilityDocumentsQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    groupBy: z.enum(PROFIT_GROUPINGS),
    key: z.string().min(1).max(64),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
).meta({ id: 'ProfitabilityDocumentsQuery' });
export type ProfitabilityDocumentsQuery = z.infer<typeof ProfitabilityDocumentsQuerySchema>;

export const ProfitabilityDocumentsSchema = z
  .object({
    documents: z.array(
      z.object({
        type: z.enum(['sale', 'sale_return']),
        id: z.uuid(),
        number: z.string(),
        businessDate: day,
        branchCode: z.string(),
        netSales: amount,
        costOfSales: amount,
        grossProfit: amount,
      }),
    ),
    total: z.number().int(),
    netSales: amount.meta({ description: 'All pages: the row.' }),
    costOfSales: amount,
    grossProfit: amount,
  })
  .meta({ id: 'ProfitabilityDocuments' });
export type ProfitabilityDocuments = z.infer<typeof ProfitabilityDocumentsSchema>;
