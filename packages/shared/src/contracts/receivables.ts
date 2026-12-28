import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { ApprovalInputSchema } from './access.js';
import { AGEING_BUCKETS, PAYABLE_DOCUMENT_STATUSES, type AgeingBucket } from './payables.js';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';
import { RECEIPT_LANGUAGES, RECEIPT_WIDTHS } from './sales.js';

/**
 * Customer payments and receivables (#128, FR-FIN-4, ADR-0016). A credit customer pays back what it owes by one of
 * the counter's payment methods (never credit), with the method's reference where it needs one (#122). A payment is
 * allocated to the customer's open credit sales, the oldest first unless chosen; what is not allocated stays on
 * account and is allocated later. It never exceeds what the customer owes. It is voided with a reason, never
 * changed. Cash taken at the counter goes into the open shift of whoever took it. Amounts are decimal strings in birr.
 */

export const CUSTOMER_PAYMENT_STATUSES = PAYABLE_DOCUMENT_STATUSES;
export type CustomerPaymentStatus = (typeof CUSTOMER_PAYMENT_STATUSES)[number];

const positiveAmount = z
  .string()
  .trim()
  .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
  .refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), 'More than zero');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .default(null);

const AllocationInputSchema = z.object({ saleId: z.uuid(), amount: positiveAmount });

/**
 * Allocations as chosen, or null for the oldest open sales first. A sale appears once; together they never exceed
 * what is left to allocate.
 */
const allocations = z
  .array(AllocationInputSchema)
  .max(200)
  .nullable()
  .default(null)
  .refine(
    (lines) => lines === null || new Set(lines.map((line) => line.saleId)).size === lines.length,
    'A sale appears once',
  )
  .meta({ description: 'What each open sale gets; null: the oldest first. [] keeps it all on account.' });

const sumOf = (lines: { amount: string }[]) => Money.sum(lines.map((line) => Money.of(line.amount)));

/** `POST /customer-payments`. */
export const RecordCustomerPaymentRequestSchema = z
  .object({
    idempotencyKey: z.uuid().meta({
      description:
        'Made by the form once per payment; sending it again with the same request returns the same payment.',
    }),
    customerId: z.uuid(),
    paymentDate: z.iso
      .date()
      .nullable()
      .default(null)
      .meta({ description: 'Today at the branch when left out; never later, never in a closed day.' }),
    methodId: z.uuid().meta({ description: 'An active payment method other than credit.' }),
    amount: positiveAmount,
    reference: optionalText(80).meta({
      description: 'The transaction id or cheque number, where the method needs one.',
    }),
    payer: optionalText(120).meta({ description: 'Who handed it over, a name or a phone number.' }),
    notes: optionalText(2000),
    intoDrawer: z
      .boolean()
      .default(false)
      .meta({ description: "Cash into the recorder's open shift drawer; always so at the counter (pos.sell)." }),
    allocations,
    referenceApproval: ApprovalInputSchema.optional().meta({
      description: 'A manager approves taking a reference already used (payments.reuse_reference).',
    }),
  })
  .superRefine((body, context) => {
    if (body.allocations && AMOUNT_PATTERN.test(body.amount)) {
      const lines = body.allocations.filter((line) => AMOUNT_PATTERN.test(line.amount));
      if (sumOf(lines).greaterThan(Money.of(body.amount))) {
        context.addIssue({ code: 'custom', path: ['allocations'], message: 'More than the payment' });
      }
    }
  });

/** `POST /customer-payments/:id/allocations`: allocate what a payment still keeps on account. */
export const AllocateCustomerPaymentRequestSchema = z.object({ allocations });

/** `POST /customer-payments/:id/void`. */
export const VoidCustomerPaymentRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Say why').max(500),
});

/** `GET /customer-payments`: the branch's payments in a period, newest first. */
export const CustomerPaymentQuerySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    customerId: z.uuid().optional(),
    status: z.enum([...CUSTOMER_PAYMENT_STATUSES, 'all']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['from'],
    message: 'The period starts before it ends',
  });

const CustomerRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
const MethodRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAm: z.string().nullable(),
  kind: z.enum(PAYMENT_METHOD_KINDS),
});
const UserRefSchema = z.object({ id: z.uuid(), name: z.string() });

export const CustomerPaymentSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    paymentDate: z.iso.date(),
    customer: CustomerRefSchema,
    method: MethodRefSchema,
    reference: z.string().nullable(),
    amount: z.string(),
    unallocated: z.string().meta({ description: 'What it keeps on account, not yet allocated to a sale.' }),
    status: z.enum(CUSTOMER_PAYMENT_STATUSES),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'CustomerPaymentSummary' });

export const CustomerPaymentListResponseSchema = z
  .object({
    payments: z.array(CustomerPaymentSummarySchema),
    total: z.int(),
    totalAmount: z.string().meta({ description: 'The posted payments of the filter, all pages.' }),
  })
  .meta({ id: 'CustomerPaymentList' });

export const CustomerPaymentSchema = CustomerPaymentSummarySchema.extend({
  payer: z.string().nullable(),
  notes: z.string().nullable(),
  shift: z.object({ id: z.uuid(), number: z.string() }).nullable(),
  allocations: z.array(
    z.object({
      saleId: z.uuid(),
      saleNumber: z.string(),
      saleDate: z.iso.date(),
      amount: z.string(),
      counts: z.boolean().meta({ description: 'False once the sale was voided: the money is back on account.' }),
      createdAt: z.iso.datetime({ offset: true }),
    }),
  ),
  customerBalance: z.string().meta({ description: 'What the customer owes now, after every document so far.' }),
  createdBy: UserRefSchema,
  voidReason: z.string().nullable(),
  voidDate: z.iso.date().nullable(),
  voidedBy: UserRefSchema.nullable(),
  voidedAt: z.iso.datetime({ offset: true }).nullable(),
}).meta({ id: 'CustomerPayment' });

/** `GET /customers/:id/open-sales`: the credit sales still owed, oldest first, to allocate a payment to. */
export const OpenSalesResponseSchema = z
  .object({
    customer: CustomerRefSchema.extend({ paymentTermsDays: z.int() }),
    balance: z.string().meta({ description: 'What the customer owes: open sales less what is kept on account.' }),
    onAccount: z.string().meta({ description: 'Paid but not yet allocated to a sale.' }),
    sales: z.array(
      z.object({
        saleId: z.uuid(),
        number: z.string(),
        businessDate: z.iso.date(),
        dueDate: z.iso.date(),
        credit: z.string().meta({ description: 'Its credit, less its returns refunded to credit.' }),
        paid: z.string(),
        owed: z.string(),
      }),
    ),
  })
  .meta({ id: 'OpenSales' });

/** `GET /receivables`: what each customer owes, aged from each sale's due date, on a day. */
export const ReceivablesQuerySchema = z.object({
  asOf: z.iso
    .date()
    .optional()
    .meta({ description: 'Age what is owed now on this date, as the payables ageing does (#140); today by default.' }),
  search: z.string().trim().max(100).optional().meta({ description: 'Words found in the customer name or code.' }),
});

const BucketsSchema = z.object(
  Object.fromEntries(AGEING_BUCKETS.map((bucket) => [bucket, z.string()])) as {
    [K in AgeingBucket]: z.ZodString;
  },
);

export const ReceivablesReportSchema = z
  .object({
    asOf: z.iso.date(),
    customers: z.array(
      z.object({
        customer: CustomerRefSchema.extend({ paymentTermsDays: z.int(), creditLimit: z.string() }),
        buckets: BucketsSchema,
        onAccount: z.string().meta({ description: 'Paid but not yet allocated; taken off the balance.' }),
        balance: z.string(),
        oldestDueDate: z.iso.date().nullable(),
      }),
    ),
    totals: z.object({ buckets: BucketsSchema, onAccount: z.string(), balance: z.string() }),
  })
  .meta({ id: 'ReceivablesReport' });

/** `GET /customer-payments/:id/receipt`: the payment as its printed receipt shows it, in the pharmacy's letterhead. */
export const CustomerPaymentReceiptSchema = z
  .object({
    payment: CustomerPaymentSchema,
    pharmacy: z.object({
      nameEn: z.string(),
      nameAm: z.string(),
      tin: z.string().nullable(),
      licenceNo: z.string().nullable(),
    }),
    branch: z.object({
      nameEn: z.string(),
      nameAm: z.string(),
      address: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    width: z.enum(RECEIPT_WIDTHS),
    language: z.enum(RECEIPT_LANGUAGES),
  })
  .meta({ id: 'CustomerPaymentReceipt' });

export type RecordCustomerPaymentRequest = z.output<typeof RecordCustomerPaymentRequestSchema>;
export type RecordCustomerPaymentBody = z.input<typeof RecordCustomerPaymentRequestSchema>;
export type AllocateCustomerPaymentRequest = z.output<typeof AllocateCustomerPaymentRequestSchema>;
export type VoidCustomerPaymentRequest = z.output<typeof VoidCustomerPaymentRequestSchema>;
export type CustomerPaymentQuery = z.output<typeof CustomerPaymentQuerySchema>;
export type CustomerPaymentSummary = z.output<typeof CustomerPaymentSummarySchema>;
export type CustomerPaymentListResponse = z.output<typeof CustomerPaymentListResponseSchema>;
export type CustomerPayment = z.output<typeof CustomerPaymentSchema>;
export type OpenSalesResponse = z.output<typeof OpenSalesResponseSchema>;
export type ReceivablesQuery = z.output<typeof ReceivablesQuerySchema>;
export type ReceivablesReport = z.output<typeof ReceivablesReportSchema>;
export type CustomerPaymentReceipt = z.output<typeof CustomerPaymentReceiptSchema>;
