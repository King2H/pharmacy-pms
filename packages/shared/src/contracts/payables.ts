import { z } from 'zod';
import { daysBetween } from '../dates.js';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { ApprovalInputSchema } from './access.js';

/**
 * Supplier payables (#54, FR-PUR-4, G25): the invoices that posted goods receipts make payable, the payments and
 * credit notes that settle them, and what is owed by age. Amounts are decimal strings in birr, to 2 places.
 */

export const SUPPLIER_PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'mobile_money'] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];

export const PAYABLE_DOCUMENT_STATUSES = ['posted', 'voided'] as const;
export type PayableDocumentStatus = (typeof PAYABLE_DOCUMENT_STATUSES)[number];

/** An invoice is open until payments and credit notes settle all of it. */
export const SUPPLIER_INVOICE_STATUSES = ['open', 'partially_paid', 'paid'] as const;
export type SupplierInvoiceStatus = (typeof SUPPLIER_INVOICE_STATUSES)[number];

/** Ageing by days past the due date (Phase 1 FR-RPT-5). */
export const AGEING_BUCKETS = ['current', 'days1To30', 'days31To60', 'days61To90', 'over90'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** The ageing bucket of what fell due on `due`, on `asOf`: payables (#54) and receivables (#128) alike. */
export function ageingBucket(due: string, asOf: string): AgeingBucket {
  const days = daysBetween(due, asOf);
  if (days <= 0) return 'current';
  if (days <= 30) return 'days1To30';
  if (days <= 60) return 'days31To60';
  if (days <= 90) return 'days61To90';
  return 'over90';
}

export const MAX_PAYMENT_ALLOCATIONS = 200;

const amountText = z.string().trim().regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places');
const positiveAmount = amountText.refine(
  (value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(),
  'More than zero',
);
const nonNegativeAmount = amountText.refine(
  (value) => !AMOUNT_PATTERN.test(value) || !Money.of(value).isNegative(),
  'Not below zero',
);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .default(null);
const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};
const supplierRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

// Invoices

export const SupplierInvoiceQuerySchema = z.object({
  supplierId: z.uuid().optional(),
  status: z
    .enum(['unpaid', 'paid', 'all'])
    .default('unpaid')
    .meta({ description: 'unpaid: an open balance is left; paid: settled in full.' }),
  ...page,
});

export const SupplierInvoiceSummarySchema = z
  .object({
    id: z.uuid(),
    supplier: supplierRef,
    goodsReceipt: z.object({ id: z.uuid(), number: z.string() }),
    invoiceNo: z.string().meta({ description: "The supplier's invoice number." }),
    invoiceDate: z.iso.date(),
    dueDate: z.iso.date(),
    subtotal: z.string().meta({ description: 'Before VAT: the goods receipt total.' }),
    taxAmount: z.string(),
    amount: z.string(),
    paid: z.string().meta({ description: 'Settled by payments that are not voided, withholding included.' }),
    credited: z.string().meta({ description: 'Lowered by credit notes that are not voided.' }),
    open: z.string(),
    status: z.enum(SUPPLIER_INVOICE_STATUSES),
    daysOverdue: z.number().int().meta({ description: 'Days past the due date today; 0 when not yet due or paid.' }),
  })
  .meta({ id: 'SupplierInvoiceSummary' });

export const SupplierInvoiceListResponseSchema = z
  .object({ invoices: z.array(SupplierInvoiceSummarySchema), total: z.number().int() })
  .meta({ id: 'SupplierInvoiceList' });

// Credit notes

export const CreateSupplierCreditNoteRequestSchema = z
  .object({
    idempotencyKey: z.uuid().meta({
      description:
        'Made by the form once per credit note; sending it again with the same request returns the same credit note.',
    }),
    invoiceId: z.uuid(),
    supplierReference: optionalText(40).meta({ description: "The supplier's own credit note number." }),
    noteDate: z.iso.date().nullable().default(null).meta({ description: 'Null: today.' }),
    amount: positiveAmount.meta({ description: 'What the invoice is lowered by, VAT included.' }),
    taxAmount: nonNegativeAmount.default('0').meta({ description: 'The VAT part of the amount.' }),
    reason: z.string().trim().min(1).max(500),
  })
  .refine(
    (note) =>
      !AMOUNT_PATTERN.test(note.amount) ||
      !AMOUNT_PATTERN.test(note.taxAmount) ||
      !Money.of(note.amount).lessThan(Money.of(note.taxAmount)),
    { path: ['taxAmount'], message: 'The VAT cannot be more than the amount' },
  );

export const SupplierCreditNoteQuerySchema = z.object({
  supplierId: z.uuid().optional(),
  ...page,
});

export const SupplierCreditNoteSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SCN-2026-000001' }),
    status: z.enum(PAYABLE_DOCUMENT_STATUSES),
    supplier: supplierRef,
    invoice: z.object({ id: z.uuid(), invoiceNo: z.string() }),
    supplierReference: z.string().nullable(),
    noteDate: z.iso.date(),
    amount: z.string(),
    taxAmount: z.string(),
    reason: z.string(),
    voidReason: z.string().nullable(),
    voidedAt: z.iso.datetime({ offset: true }).nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'SupplierCreditNote' });

export const SupplierCreditNoteListResponseSchema = z
  .object({ creditNotes: z.array(SupplierCreditNoteSchema), total: z.number().int() })
  .meta({ id: 'SupplierCreditNoteList' });

// Payments

export const CreateSupplierPaymentRequestSchema = z
  .object({
    idempotencyKey: z.uuid().meta({
      description:
        'Made by the form once per payment; sending it again with the same request returns the same payment.',
    }),
    supplierId: z.uuid(),
    paymentDate: z.iso.date().nullable().default(null).meta({ description: 'Null: today. Never in the future.' }),
    method: z.enum(SUPPLIER_PAYMENT_METHODS),
    reference: optionalText(60).meta({
      description:
        'The cheque number or the transfer or mobile money id: required for every method but cash, never one already used (#122).',
    }),
    notes: optionalText(2000),
    withhold: z
      .boolean()
      .default(false)
      .meta({ description: 'Withhold tax on invoices that reach the threshold (setting payables.withholding_*).' }),
    allocations: z
      .array(
        z.object({
          invoiceId: z.uuid(),
          amount: positiveAmount.meta({ description: 'Settled, withholding included.' }),
        }),
      )
      .min(1)
      .max(MAX_PAYMENT_ALLOCATIONS),
    referenceApproval: ApprovalInputSchema.optional().meta({
      description:
        'A user with payments.reuse_reference approving a payment reference already used (PAYMENT_REFERENCE_USED without it).',
    }),
  })
  .superRefine((payment, ctx) => {
    if (payment.method !== 'cash' && payment.reference === null) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Enter the cheque number or transaction id' });
    }
    const seen = new Set<string>();
    payment.allocations.forEach((allocation, index) => {
      if (seen.has(allocation.invoiceId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['allocations', index, 'invoiceId'],
          message: 'The invoice is on another line',
        });
      }
      seen.add(allocation.invoiceId);
    });
  });

export const VoidPayableDocumentRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export const SupplierPaymentQuerySchema = z.object({
  supplierId: z.uuid().optional(),
  status: z.enum([...PAYABLE_DOCUMENT_STATUSES, 'all']).default('all'),
  ...page,
});

export const SupplierPaymentSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SPY-2026-000001' }),
    status: z.enum(PAYABLE_DOCUMENT_STATUSES),
    supplier: supplierRef,
    paymentDate: z.iso.date(),
    method: z.enum(SUPPLIER_PAYMENT_METHODS),
    reference: z.string().nullable(),
    amount: z.string().meta({ description: 'Settled: paid to the supplier plus withheld.' }),
    withholdingAmount: z.string(),
    paidAmount: z.string().meta({ description: 'Paid to the supplier.' }),
    invoices: z.number().int(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'SupplierPaymentSummary' });

export const SupplierPaymentAllocationSchema = z
  .object({
    invoiceId: z.uuid(),
    invoiceNo: z.string(),
    invoiceDate: z.iso.date(),
    dueDate: z.iso.date(),
    amount: z.string(),
    withholdingAmount: z.string(),
  })
  .meta({ id: 'SupplierPaymentAllocation' });

export const SupplierPaymentSchema = SupplierPaymentSummarySchema.omit({ invoices: true })
  .extend({
    withholdingRate: z.string().nullable().meta({ description: 'Percent applied, when tax was withheld.' }),
    notes: z.string().nullable(),
    allocations: z.array(SupplierPaymentAllocationSchema),
    createdBy: z.string().nullable(),
    voidReason: z.string().nullable(),
    voidedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .meta({ id: 'SupplierPayment' });

export const SupplierPaymentListResponseSchema = z
  .object({ payments: z.array(SupplierPaymentSummarySchema), total: z.number().int() })
  .meta({ id: 'SupplierPaymentList' });

/** One invoice with what settled it. */
export const SupplierInvoiceSchema = SupplierInvoiceSummarySchema.extend({
  payments: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      status: z.enum(PAYABLE_DOCUMENT_STATUSES),
      paymentDate: z.iso.date(),
      method: z.enum(SUPPLIER_PAYMENT_METHODS),
      amount: z.string(),
      withholdingAmount: z.string(),
    }),
  ),
  creditNotes: z.array(SupplierCreditNoteSchema),
  createdAt: z.iso.datetime({ offset: true }),
}).meta({ id: 'SupplierInvoice' });

// Balances and ageing

export const PayablesQuerySchema = z.object({
  asOf: z.iso.date().optional().meta({ description: 'Ageing on this date; today by default.' }),
});

const bucketAmounts = {
  current: z.string().meta({ description: 'Not yet due.' }),
  days1To30: z.string(),
  days31To60: z.string(),
  days61To90: z.string(),
  over90: z.string(),
  total: z.string(),
};

export const PayablesResponseSchema = z
  .object({
    asOf: z.iso.date(),
    suppliers: z.array(z.object({ supplier: supplierRef, invoices: z.number().int(), ...bucketAmounts })),
    totals: z.object(bucketAmounts),
    withholding: z
      .object({ enabled: z.boolean(), ratePercent: z.string(), threshold: z.string() })
      .meta({ description: 'The withholding rule in force, for the payment form.' }),
  })
  .meta({ id: 'Payables' });

export type SupplierInvoiceQuery = z.output<typeof SupplierInvoiceQuerySchema>;
export type SupplierInvoiceSummary = z.infer<typeof SupplierInvoiceSummarySchema>;
export type SupplierInvoice = z.infer<typeof SupplierInvoiceSchema>;
export type SupplierInvoiceListResponse = z.infer<typeof SupplierInvoiceListResponseSchema>;
export type CreateSupplierCreditNoteRequest = z.output<typeof CreateSupplierCreditNoteRequestSchema>;
export type CreateSupplierCreditNoteBody = z.input<typeof CreateSupplierCreditNoteRequestSchema>;
export type SupplierCreditNoteQuery = z.output<typeof SupplierCreditNoteQuerySchema>;
export type SupplierCreditNote = z.infer<typeof SupplierCreditNoteSchema>;
export type SupplierCreditNoteListResponse = z.infer<typeof SupplierCreditNoteListResponseSchema>;
export type CreateSupplierPaymentRequest = z.output<typeof CreateSupplierPaymentRequestSchema>;
export type CreateSupplierPaymentBody = z.input<typeof CreateSupplierPaymentRequestSchema>;
export type VoidPayableDocumentRequest = z.output<typeof VoidPayableDocumentRequestSchema>;
export type SupplierPaymentQuery = z.output<typeof SupplierPaymentQuerySchema>;
export type SupplierPaymentSummary = z.infer<typeof SupplierPaymentSummarySchema>;
export type SupplierPayment = z.infer<typeof SupplierPaymentSchema>;
export type SupplierPaymentListResponse = z.infer<typeof SupplierPaymentListResponseSchema>;
export type PayablesQuery = z.output<typeof PayablesQuerySchema>;
export type PayablesResponse = z.infer<typeof PayablesResponseSchema>;
