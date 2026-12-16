import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { PHONE_PATTERN, SUPPLIER_CODE_PATTERN, TIN_PATTERN } from './suppliers.js';

/**
 * Credit customers (#85, ADR-0007 §3): institutions that buy on credit (a clinic, an NGO, a company). What a
 * customer owes is never stored: it is what its credit sales, returns and payments add up to (ADR-0016). The credit
 * limit caps it. Never deleted, only deactivated. The counter finds them by search (pos.sell); finance.manage keeps
 * them.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();
const optionalPattern = (pattern: RegExp, message: string, squash = false) =>
  z
    .string()
    .trim()
    .transform((value) => (squash ? value.replace(/\s+/g, '') : value.replace(/\s+/g, ' ')))
    .transform((value) => (value === '' ? null : value))
    .pipe(z.string().regex(pattern, message).nullable())
    .nullable();

export const CustomerSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    tin: z.string().nullable(),
    contactName: z.string().nullable(),
    phone: z.string().nullable(),
    address: z.string().nullable(),
    creditLimit: z.string().meta({ description: 'Birr, 2 decimals: the most the customer may owe.' }),
    paymentTermsDays: z.int().meta({ description: 'Days after a credit sale its payment is due (#128).' }),
    notes: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Customer' });

/** `GET /customers`: found by search, a page at a time. */
export const CustomerQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the name, code, TIN or phone.' }),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const CustomerListResponseSchema = z
  .object({ customers: z.array(CustomerSchema), total: z.number().int() })
  .meta({ id: 'CustomerList' });

const creditLimit = z
  .string()
  .trim()
  .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
  .refine((value) => !AMOUNT_PATTERN.test(value) || !Money.of(value).isNegative(), 'Not below zero');

const customerFields = {
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(SUPPLIER_CODE_PATTERN, 'Capital letters, digits and -, 2 to 20 characters'),
  name: z.string().trim().min(1).max(200),
  tin: optionalPattern(TIN_PATTERN, 'Ten digits', true),
  contactName: optionalText(120),
  phone: optionalPattern(PHONE_PATTERN, 'A phone number, e.g. +251 911 234567'),
  address: optionalText(500),
  creditLimit,
  paymentTermsDays: z.coerce.number().int('Whole days').min(0, 'Not below zero').max(365, 'At most 365 days'),
  notes: optionalText(2000),
};

/** A new credit customer. Without a code it gets the next of the C00001 series. */
export const CreateCustomerRequestSchema = z.object({
  code: customerFields.code.optional(),
  name: customerFields.name,
  tin: customerFields.tin.optional().default(null),
  contactName: customerFields.contactName.optional().default(null),
  phone: customerFields.phone.optional().default(null),
  address: customerFields.address.optional().default(null),
  creditLimit: customerFields.creditLimit.default('0'),
  paymentTermsDays: customerFields.paymentTermsDays.default(30),
  notes: customerFields.notes.optional().default(null),
});

/** The code is fixed once created; customers are deactivated, never deleted. */
export const UpdateCustomerRequestSchema = z
  .object({ ...customerFields, isActive: z.boolean() })
  .omit({ code: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export type Customer = z.infer<typeof CustomerSchema>;
export type CustomerQuery = z.output<typeof CustomerQuerySchema>;
export type CustomerListResponse = z.infer<typeof CustomerListResponseSchema>;
export type CreateCustomerRequest = z.output<typeof CreateCustomerRequestSchema>;
export type UpdateCustomerRequest = z.output<typeof UpdateCustomerRequestSchema>;
