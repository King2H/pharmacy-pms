import { z } from 'zod';
import { addDays } from '../dates.js';

// The management P&L (#130, FR-FIN-6, G26): the owner's view, read from the documents and the stock ledger.

const day = z.iso.date();
const amount = z.string().meta({ description: 'Birr, two decimals; negative is a loss or a credit.' });

/** The longest period one report covers: two years and a day, enough for a fiscal year and the one before. */
export const MAX_PNL_DAYS = 732;

/** The signed-in branch, or every branch of the organization. */
export const PNL_SCOPES = ['branch', 'all'] as const;
export type PnlScope = (typeof PNL_SCOPES)[number];

/**
 * Stock lost or found, at the cost each lot carried, each on its own line: the adjustments by reason, the count
 * differences, and the disposals of expired stock apart from the other disposals.
 */
export const STOCK_LOSS_LINES = [
  'damage',
  'breakage',
  'loss',
  'found',
  'correction',
  'count',
  'expired_disposed',
  'other_disposed',
] as const;
export type StockLossLine = (typeof STOCK_LOSS_LINES)[number];

/** The lines a reader can open to see the documents behind them. */
export const PNL_LINES = [
  'sales',
  'returns',
  'cost_of_sales',
  ...STOCK_LOSS_LINES,
  'expenses',
  'purchase_vat',
] as const;
export type PnlLine = (typeof PNL_LINES)[number];

/** The lines read from lot costs: they need costs.view. */
export const PNL_COST_LINES: readonly PnlLine[] = ['cost_of_sales', ...STOCK_LOSS_LINES];

/** The period every report takes: its first and last business days, and the branch or every branch. */
export const reportPeriod = {
  from: day,
  to: day,
  scope: z.enum(PNL_SCOPES).default('branch'),
};

/** A report's period runs forward and is at most MAX_PNL_DAYS long. */
export const withinReportPeriod = <T extends { from: string; to: string }>(schema: z.ZodType<T>) =>
  schema
    .refine((q) => q.from <= q.to, { path: ['to'], message: 'The period ends on or after its first day' })
    .refine((q) => q.to < addDays(q.from, MAX_PNL_DAYS), {
      path: ['to'],
      message: `A period is at most ${MAX_PNL_DAYS} days`,
    });

/** `GET /profit-and-loss`: a day, a month, a fiscal year or any range, by business date. */
export const ProfitAndLossQuerySchema = withinReportPeriod(z.object(reportPeriod)).meta({ id: 'ProfitAndLossQuery' });
export type ProfitAndLossQuery = z.infer<typeof ProfitAndLossQuerySchema>;

const NamedRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });

export const ProfitAndLossSchema = z
  .object({
    from: day,
    to: day,
    scope: z.enum(PNL_SCOPES),
    branch: NamedRefSchema.nullable().meta({ description: 'The branch reported; null for every branch.' }),
    costsShown: z.boolean().meta({ description: 'False without costs.view: the lines from lot costs are null.' }),
    revenue: z.object({
      sales: amount.meta({ description: 'Sales lines, tax included, after discounts; voided sales left out.' }),
      discounts: amount.meta({ description: 'What the discounts took off those sales (already deducted).' }),
      returns: amount.meta({ description: 'What returns gave back, tax included.' }),
      rounding: amount.meta({ description: 'Cash rounding on sales less that on returns.' }),
      netSales: amount.meta({ description: 'Sales less returns, with rounding, tax included.' }),
      outputVat: amount.meta({ description: 'VAT in net sales: owed to the tax office, not income.' }),
      netSalesExVat: amount,
    }),
    costOfSales: amount.nullable().meta({ description: 'Lot cost of what was sold, less what returns took back.' }),
    grossProfit: amount.nullable(),
    grossMarginPercent: z.string().nullable().meta({ description: 'Gross profit over net sales before VAT.' }),
    stockLosses: z
      .object({
        lines: z.array(z.object({ line: z.enum(STOCK_LOSS_LINES), amount })),
        total: amount,
      })
      .nullable()
      .meta({ description: 'At lot cost; positive is a loss, negative stock found.' }),
    expenses: z.object({
      lines: z.array(z.object({ category: NamedRefSchema, amount })),
      purchaseVat: amount.meta({
        description:
          'VAT on supplier invoices, less credit notes, on days not under VAT: a cost, as it is not recovered.',
      }),
      total: amount,
    }),
    netProfit: amount.nullable(),
  })
  .meta({ id: 'ProfitAndLoss' });
export type ProfitAndLoss = z.infer<typeof ProfitAndLossSchema>;

/** `GET /profit-and-loss/documents`: the documents behind one line. */
export const ProfitAndLossDocumentsQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    line: z.enum(PNL_LINES),
    categoryId: z.uuid().optional().meta({ description: 'With line=expenses: one category.' }),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
).meta({ id: 'ProfitAndLossDocumentsQuery' });
export type ProfitAndLossDocumentsQuery = z.infer<typeof ProfitAndLossDocumentsQuerySchema>;

export const PNL_DOCUMENT_TYPES = [
  'sale',
  'sale_return',
  'stock_adjustment',
  'stock_count',
  'disposal',
  'expense',
  'supplier_invoice',
  'supplier_credit_note',
] as const;
export type PnlDocumentType = (typeof PNL_DOCUMENT_TYPES)[number];

export const ProfitAndLossDocumentsSchema = z
  .object({
    documents: z.array(
      z.object({
        type: z.enum(PNL_DOCUMENT_TYPES),
        id: z.uuid(),
        number: z.string(),
        businessDate: day,
        branchCode: z.string(),
        amount: amount.meta({ description: 'What the document adds to the line.' }),
      }),
    ),
    total: z.number().int().meta({ description: 'Documents behind the line, all pages.' }),
    sum: amount.meta({ description: 'The line: the documents added up, all pages.' }),
  })
  .meta({ id: 'ProfitAndLossDocuments' });
export type ProfitAndLossDocuments = z.infer<typeof ProfitAndLossDocumentsSchema>;
