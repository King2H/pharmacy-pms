import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { ApprovalInputSchema } from './access.js';
import { AttachmentSchema } from './prescriptions.js';
import { PAYABLE_DOCUMENT_STATUSES, SUPPLIER_PAYMENT_METHODS } from './payables.js';

/**
 * Expenses (#127, FR-FIN-3): running costs the pharmacy pays (rent, salaries, utilities), in categories that are
 * data in both languages. An expense is recorded once and never edited: a mistake is voided, with a reason, and
 * recorded again. Every method but cash carries its reference (the cheque number or transaction id, #122). Cash may
 * come from the counter drawer: it is then taken out of the recorder's open shift. Amounts are decimal strings in
 * birr, to 2 places; the VAT is the part of the amount that the payee's invoice shows as VAT.
 */

export const EXPENSE_METHODS = SUPPLIER_PAYMENT_METHODS;
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number];
export const EXPENSE_STATUSES = PAYABLE_DOCUMENT_STATUSES;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export const EXPENSE_CATEGORY_CODE_PATTERN = /^[A-Z0-9_-]{1,20}$/;

const amountText = z.string().trim().regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .default(null);
const search = z
  .string()
  .trim()
  .max(100)
  .optional()
  .meta({ description: 'Words, each found in part of the name (either language) or code.' });

// Categories

export const ExpenseCategorySchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'ExpenseCategory' });

/** `GET /expense-categories`: by English name. */
export const ExpenseCategoryQuerySchema = z.object({
  search,
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(200).default(200),
});

export const ExpenseCategoryListResponseSchema = z
  .object({ categories: z.array(ExpenseCategorySchema) })
  .meta({ id: 'ExpenseCategoryList' });

const categoryNames = {
  nameEn: z.string().trim().min(1).max(80),
  nameAm: z
    .string()
    .trim()
    .max(80)
    .transform((value) => value || null)
    .nullable(),
};

export const CreateExpenseCategoryRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(EXPENSE_CATEGORY_CODE_PATTERN, 'Capital letters, digits, - and _, up to 20 characters'),
  nameEn: categoryNames.nameEn,
  nameAm: categoryNames.nameAm.optional().default(null),
});

/** The code is fixed; a category is switched off, never deleted. */
export const UpdateExpenseCategoryRequestSchema = z
  .object({ ...categoryNames, isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

// Expenses

export const RecordExpenseRequestSchema = z
  .object({
    idempotencyKey: z.uuid().meta({
      description:
        'Made by the form once per expense; sending it again with the same request returns the same expense.',
    }),
    expenseDate: z.iso
      .date()
      .nullable()
      .default(null)
      .meta({ description: 'The business day it was paid; omitted: today. Not in a closed day.' }),
    categoryId: z.uuid(),
    payee: z.string().trim().min(1).max(120),
    description: optionalText(500),
    amount: amountText
      .refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), 'More than zero')
      .meta({ description: 'Paid, VAT included.' }),
    vatAmount: amountText
      .refine((value) => !AMOUNT_PATTERN.test(value) || !Money.of(value).isNegative(), 'Not below zero')
      .default('0')
      .meta({ description: "The VAT on the payee's invoice, part of the amount." }),
    method: z.enum(EXPENSE_METHODS),
    reference: optionalText(80).meta({
      description: 'The cheque number or transaction id: required for every method but cash, never for cash.',
    }),
    fromDrawer: z.boolean().default(false).meta({
      description:
        "Cash taken from the recorder's open shift at this branch (today only); otherwise cash from the safe.",
    }),
    referenceApproval: ApprovalInputSchema.optional().meta({
      description:
        'A user with payments.reuse_reference approving a payment reference already used (PAYMENT_REFERENCE_USED without it).',
    }),
  })
  .superRefine((expense, ctx) => {
    if (expense.method === 'cash' && expense.reference !== null) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Cash takes no reference' });
    }
    if (expense.method !== 'cash' && expense.reference === null) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Enter the cheque number or transaction id' });
    }
    if (expense.method !== 'cash' && expense.fromDrawer) {
      ctx.addIssue({ code: 'custom', path: ['fromDrawer'], message: 'Only cash comes from the drawer' });
    }
    if (
      AMOUNT_PATTERN.test(expense.amount) &&
      AMOUNT_PATTERN.test(expense.vatAmount) &&
      Money.of(expense.amount).isPositive() &&
      !Money.of(expense.vatAmount).lessThan(Money.of(expense.amount))
    ) {
      ctx.addIssue({ code: 'custom', path: ['vatAmount'], message: 'The VAT is less than the amount' });
    }
  });

export const VoidExpenseRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export const ExpenseQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  categoryId: z.uuid().optional(),
  payee: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the payee, the number or the reference.' }),
  status: z
    .enum([...EXPENSE_STATUSES, 'all'])
    .default('posted')
    .meta({ description: 'Totals count posted expenses only, whatever the status asked for.' }),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const categoryRef = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string().nullable() });
const userRef = z.object({ id: z.uuid(), name: z.string() });

export const ExpenseSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-EXP-2026-000001' }),
    status: z.enum(EXPENSE_STATUSES),
    expenseDate: z.iso.date(),
    category: categoryRef,
    payee: z.string(),
    amount: z.string(),
    vatAmount: z.string(),
    method: z.enum(EXPENSE_METHODS),
    reference: z.string().nullable(),
    fromDrawer: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'ExpenseSummary' });

export const ExpenseCategoryTotalSchema = z
  .object({ category: categoryRef, count: z.number().int(), amount: z.string(), vatAmount: z.string() })
  .meta({ id: 'ExpenseCategoryTotal' });

export const ExpenseListResponseSchema = z
  .object({
    expenses: z.array(ExpenseSummarySchema),
    total: z.number().int(),
    byCategory: z
      .array(ExpenseCategoryTotalSchema)
      .meta({ description: 'Posted expenses that match the filter, all pages, by category; largest first.' }),
    totalAmount: z.string(),
    totalVat: z.string(),
  })
  .meta({ id: 'ExpenseList' });

export const ExpenseSchema = ExpenseSummarySchema.extend({
  description: z.string().nullable(),
  shift: z
    .object({ id: z.uuid(), number: z.string() })
    .nullable()
    .meta({ description: 'The shift whose drawer paid it, when paid from the drawer.' }),
  createdBy: userRef,
  voidReason: z.string().nullable(),
  voidedBy: userRef.nullable(),
  voidedAt: z.iso.datetime({ offset: true }).nullable(),
  attachments: z.array(AttachmentSchema).meta({ description: 'Receipt photos and scans (ADR-0017).' }),
}).meta({ id: 'Expense' });

export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;
export type ExpenseCategoryQuery = z.output<typeof ExpenseCategoryQuerySchema>;
export type ExpenseCategoryListResponse = z.infer<typeof ExpenseCategoryListResponseSchema>;
export type CreateExpenseCategoryRequest = z.output<typeof CreateExpenseCategoryRequestSchema>;
export type UpdateExpenseCategoryRequest = z.output<typeof UpdateExpenseCategoryRequestSchema>;
export type RecordExpenseRequest = z.output<typeof RecordExpenseRequestSchema>;
export type RecordExpenseBody = z.input<typeof RecordExpenseRequestSchema>;
export type VoidExpenseRequest = z.output<typeof VoidExpenseRequestSchema>;
export type ExpenseQuery = z.output<typeof ExpenseQuerySchema>;
export type ExpenseSummary = z.infer<typeof ExpenseSummarySchema>;
export type ExpenseCategoryTotal = z.infer<typeof ExpenseCategoryTotalSchema>;
export type ExpenseListResponse = z.infer<typeof ExpenseListResponseSchema>;
export type Expense = z.infer<typeof ExpenseSchema>;
