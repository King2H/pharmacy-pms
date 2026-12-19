import { z } from 'zod';
import { daysBetween } from '../dates.js';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { TAX_RATE_KINDS, TAX_REGIMES } from '../tax.js';
import { ApprovalInputSchema } from './access.js';
import { TaxCategorySchema } from './products.js';

/**
 * Tax regimes and dated rates (#129, FR-FIN-5, ADR-0013). The organization's regime and its rates are kept as
 * changes from a date, never edited. A change starts tomorrow at the earliest (a regime on the first day of a
 * Gregorian or Ethiopian month), needs settings.manage and a second user's approval with a reason, and may be
 * withdrawn, with an approval again, until it starts. The summary is for the tax adviser's review, not a filed return.
 */

export const TaxRegimeSchema = z.enum(TAX_REGIMES).meta({
  description:
    'vat: prices include VAT and sales documents show it. turnover_tax and presumptive: no tax line on sales.',
});
export const TaxRateKindSchema = z
  .enum(TAX_RATE_KINDS)
  .meta({ description: 'withholding: on purchases (G25), with the invoice amount before VAT it applies from.' });
export const TAX_RULE_STATUSES = ['superseded', 'in_force', 'scheduled'] as const;
export const TaxRuleStatusSchema = z.enum(TAX_RULE_STATUSES);

const day = z.iso.date();
const percentText = z
  .string()
  .trim()
  .regex(/^\d{1,2}(\.\d{1,2})?$/, 'A percentage below 100, up to 2 decimals');
const amountText = z.string().trim().regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places');

export const TaxRegimeChangeSchema = z
  .object({
    id: z.uuid(),
    regime: TaxRegimeSchema,
    effectiveFrom: day,
    status: TaxRuleStatusSchema,
    reason: z.string(),
    createdBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'TaxRegimeChange' });

export const TaxRateChangeSchema = z
  .object({
    id: z.uuid(),
    kind: TaxRateKindSchema,
    effectiveFrom: day,
    status: TaxRuleStatusSchema,
    ratePercent: z.string().meta({ description: 'Percent, e.g. "15.00".' }),
    threshold: z.string().nullable().meta({ description: 'Withholding only: birr before VAT.' }),
    reason: z.string(),
    createdBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'TaxRateChange' });

/** `GET /tax/configuration`: what is in force today, and every change, the latest first. */
export const TaxConfigurationSchema = z
  .object({
    today: day,
    regime: TaxRegimeSchema,
    rates: z.object({
      vat: z.string(),
      turnoverTax: z.string(),
      withholding: z.object({ ratePercent: z.string(), threshold: z.string() }),
    }),
    regimeChanges: z.array(TaxRegimeChangeSchema),
    rateChanges: z.array(TaxRateChangeSchema),
  })
  .meta({ id: 'TaxConfiguration' });

/** `POST /tax/regimes`: the regime from a later first day of a month. The approval's reason is the change's. */
export const ScheduleTaxRegimeRequestSchema = z.object({
  regime: TaxRegimeSchema,
  effectiveFrom: day,
  approval: ApprovalInputSchema,
});

/** `POST /tax/rates`: a rate from a later day; withholding also gives its threshold. */
export const ScheduleTaxRateRequestSchema = z
  .object({
    kind: TaxRateKindSchema,
    effectiveFrom: day,
    ratePercent: percentText,
    threshold: amountText.nullable().default(null),
    approval: ApprovalInputSchema,
  })
  .superRefine((body, ctx) => {
    if (body.kind !== 'turnover_tax' && !Money.of(body.ratePercent).isPositive()) {
      ctx.addIssue({ code: 'custom', path: ['ratePercent'], message: 'More than zero' });
    }
    if ((body.kind === 'withholding') !== (body.threshold !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['threshold'],
        message: body.kind === 'withholding' ? 'Give the threshold' : 'Only withholding has a threshold',
      });
    }
    if (body.threshold !== null && Money.of(body.threshold).isNegative()) {
      ctx.addIssue({ code: 'custom', path: ['threshold'], message: 'Zero or more' });
    }
  });

/** `POST /tax/regimes/:id/withdraw` and `POST /tax/rates/:id/withdraw`: a change that has not started. */
export const WithdrawTaxChangeRequestSchema = z.object({ approval: ApprovalInputSchema });

// A product's tax category from a date (#129).

export const ProductTaxCategoryChangeSchema = z
  .object({
    id: z.uuid(),
    category: TaxCategorySchema,
    effectiveFrom: day,
    status: TaxRuleStatusSchema,
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'ProductTaxCategoryChange' });

/** `GET /products/:id/tax-categories`: the category in force today and every change, the latest first. */
export const ProductTaxCategoriesSchema = z
  .object({
    today: day,
    category: TaxCategorySchema,
    changes: z.array(ProductTaxCategoryChangeSchema),
  })
  .meta({ id: 'ProductTaxCategories' });

/** `POST /products/:id/tax-categories`: the category from a later day, with a reason. */
export const ScheduleProductTaxCategoryRequestSchema = z.object({
  category: TaxCategorySchema,
  effectiveFrom: day,
  reason: z.string().trim().min(3).max(500),
});

export const ProductTaxCategoryParamsSchema = z.object({ id: z.uuid(), changeId: z.uuid() });

// The tax summary.

/** `GET /tax/summary`: a month of either calendar by day, or an Ethiopian fiscal year by Ethiopian month. */
/** The longest range the tax summary reads at once: a year. */
export const MAX_TAX_SUMMARY_DAYS = 366;

export const TaxSummaryQuerySchema = z
  .object({
    period: z.enum(['month', 'fiscal_year', 'range']).default('month'),
    calendar: z.enum(['gregorian', 'ethiopian']).default('ethiopian'),
    year: z.coerce.number().int().min(1900).max(2200).optional(),
    month: z.coerce.number().int().min(1).max(13).optional(),
    from: z.iso.date().optional().meta({ description: 'First day of a range (period=range).' }),
    to: z.iso.date().optional().meta({ description: 'Last day of a range (period=range).' }),
  })
  .superRefine((query, ctx) => {
    if (query.period === 'range') {
      if (!query.from || !query.to) {
        ctx.addIssue({ code: 'custom', path: [query.from ? 'to' : 'from'], message: 'Give the first and last day' });
      } else if (query.from > query.to) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'The period ends before it starts' });
      } else if (daysBetween(query.from, query.to) >= MAX_TAX_SUMMARY_DAYS) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_TAX_SUMMARY_DAYS} days at a time` });
      }
      return;
    }
    if (query.year === undefined) ctx.addIssue({ code: 'custom', path: ['year'], message: 'Give the year' });
    if (query.period === 'month' && query.month === undefined) {
      ctx.addIssue({ code: 'custom', path: ['month'], message: 'Give the month' });
    }
    if (query.period === 'month' && query.calendar === 'gregorian' && (query.month ?? 0) > 12) {
      ctx.addIssue({ code: 'custom', path: ['month'], message: 'A Gregorian month is 1 to 12' });
    }
  });

const figures = {
  sales: z.string().meta({ description: 'Sales, tax included, voided sales left out.' }),
  returns: z.string().meta({ description: 'What returns took back, tax included.' }),
  netSales: z.string(),
  outputVat: z.string().meta({ description: 'VAT on sales less VAT on returns.' }),
  inputVat: z.string().meta({ description: 'VAT on supplier invoices, less credit notes, and on expenses.' }),
  vatDifference: z.string().meta({ description: 'Output VAT less input VAT.' }),
  turnoverTax: z
    .string()
    .meta({ description: 'Net sales at the turnover-tax rate of each day, on the days that regime is in force.' }),
};

export const TaxSummaryRowSchema = z.object({ from: day, to: day, ...figures }).meta({ id: 'TaxSummaryRow' });

export const TaxSummarySchema = z
  .object({
    from: day,
    to: day,
    regimes: z.array(z.object({ regime: TaxRegimeSchema, from: day, to: day })),
    rows: z.array(TaxSummaryRowSchema),
    totals: z.object(figures),
    outputVatByRate: z.array(
      z.object({
        category: TaxCategorySchema,
        ratePercent: z.string(),
        sales: z.string(),
        vat: z.string(),
        returns: z.string(),
        returnsVat: z.string(),
      }),
    ),
    inputVat: z.object({
      supplierInvoices: z.string(),
      creditNotes: z.string(),
      expenses: z.string(),
      total: z.string(),
    }),
  })
  .meta({
    id: 'TaxSummary',
    description: "For the tax adviser's review, not a filed return. Every branch of the organization.",
  });

export type TaxRuleStatus = z.infer<typeof TaxRuleStatusSchema>;
export type TaxRegimeChange = z.infer<typeof TaxRegimeChangeSchema>;
export type TaxRateChange = z.infer<typeof TaxRateChangeSchema>;
export type TaxConfiguration = z.infer<typeof TaxConfigurationSchema>;
export type ScheduleTaxRegimeRequest = z.output<typeof ScheduleTaxRegimeRequestSchema>;
export type ScheduleTaxRateRequest = z.output<typeof ScheduleTaxRateRequestSchema>;
export type WithdrawTaxChangeRequest = z.output<typeof WithdrawTaxChangeRequestSchema>;
export type ProductTaxCategoryChange = z.infer<typeof ProductTaxCategoryChangeSchema>;
export type ProductTaxCategories = z.infer<typeof ProductTaxCategoriesSchema>;
export type ScheduleProductTaxCategoryRequest = z.output<typeof ScheduleProductTaxCategoryRequestSchema>;
export type TaxSummaryQuery = z.output<typeof TaxSummaryQuerySchema>;
export type TaxSummaryRow = z.infer<typeof TaxSummaryRowSchema>;
export type TaxSummary = z.infer<typeof TaxSummarySchema>;
