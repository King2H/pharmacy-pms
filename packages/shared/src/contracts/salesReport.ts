import { z } from 'zod';
import { PNL_SCOPES, reportPeriod, withinReportPeriod } from './profitAndLoss.js';

// The sales report (#135, FR-RPT-1): what was sold in a period, read from the sales, returns and voids.

const day = z.iso.date();
const amount = z.string().meta({ description: 'Birr, two decimals, tax included.' });

/** What the rows are grouped by. Takings by payment method come with every grouping. */
export const SALES_GROUPINGS = ['day', 'shift', 'seller', 'product', 'category'] as const;
export type SalesGrouping = (typeof SALES_GROUPINGS)[number];

/** `GET /reports/sales`. */
export const SalesReportQuerySchema = withinReportPeriod(
  z.object({ ...reportPeriod, groupBy: z.enum(SALES_GROUPINGS).default('day') }),
).meta({ id: 'SalesReportQuery' });
export type SalesReportQuery = z.infer<typeof SalesReportQuerySchema>;

const figures = {
  sales: amount.meta({ description: 'Sales lines after discounts; voided sales left out.' }),
  discounts: amount.meta({ description: 'What discounts took off those lines (already deducted).' }),
  returns: amount.meta({ description: 'What returns dated in the period gave back for these lines.' }),
  netSales: amount.meta({ description: 'Sales less returns.' }),
  vat: amount.meta({ description: 'VAT in net sales; zero outside VAT.' }),
  saleCount: z.number().int().meta({ description: 'Sales with a line in the row.' }),
  returnCount: z.number().int(),
};

const NamedRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });

export const SalesReportRowSchema = z.object({
  key: z
    .string()
    .meta({ description: 'The day, or the id of the shift, seller, product or category; "none" for no category.' }),
  label: z.string().meta({ description: 'The shift number, seller, product or category name (English).' }),
  labelAm: z.string().nullable().meta({ description: 'The Amharic name, where there is one.' }),
  detail: z.string().nullable().meta({ description: "The seller's username, the product's code, the shift's seller." }),
  ...figures,
});
export type SalesReportRow = z.infer<typeof SalesReportRowSchema>;

export const SalesReportSchema = z
  .object({
    from: day,
    to: day,
    scope: z.enum(PNL_SCOPES),
    groupBy: z.enum(SALES_GROUPINGS),
    branch: NamedRefSchema.nullable().meta({ description: 'The branch reported; null for every branch.' }),
    ownSalesOnly: z.boolean().meta({ description: 'True for a seller without reports.all: only their own sales.' }),
    rows: z.array(SalesReportRowSchema),
    totals: z.object({
      ...figures,
      rounding: amount.meta({ description: 'Cash rounding on sales less that on returns.' }),
      netSales: amount.meta({ description: 'The rows added up, with rounding: the P&L net sales.' }),
    }),
    voided: z.object({
      count: z.number().int(),
      amount: amount.meta({ description: 'Sales dated in the period and then voided: in no row.' }),
    }),
    methods: z
      .array(
        z.object({
          method: NamedRefSchema.extend({ kind: z.string() }),
          taken: amount.meta({ description: 'Paid by the method in the sales of the period.' }),
          voided: amount.meta({ description: 'Given back by voids dated in the period.' }),
          refunded: amount.meta({ description: 'Refunded by the method on returns of the period.' }),
          net: amount,
        }),
      )
      .meta({ description: 'Takings by method, as the day close counts them; credit is credit sold.' }),
    customerPayments: amount.meta({
      description: 'Credit customers paid back in the period (#128): money in, but not sales, so kept apart.',
    }),
  })
  .meta({ id: 'SalesReport' });
export type SalesReport = z.infer<typeof SalesReportSchema>;

/** `GET /reports/sales/documents`: the sales and returns behind one row. */
export const SalesReportDocumentsQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    groupBy: z.enum(SALES_GROUPINGS),
    key: z.string().min(1).max(64),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
).meta({ id: 'SalesReportDocumentsQuery' });
export type SalesReportDocumentsQuery = z.infer<typeof SalesReportDocumentsQuerySchema>;

export const SalesReportDocumentsSchema = z
  .object({
    documents: z.array(
      z.object({
        type: z.enum(['sale', 'sale_return']),
        id: z.uuid(),
        number: z.string(),
        businessDate: day,
        branchCode: z.string(),
        seller: z.string(),
        amount: amount.meta({ description: "The document's lines in the row; negative for a return." }),
      }),
    ),
    total: z.number().int(),
    sum: amount.meta({ description: "The row's net sales: the documents added up, all pages." }),
  })
  .meta({ id: 'SalesReportDocuments' });
export type SalesReportDocuments = z.infer<typeof SalesReportDocumentsSchema>;
