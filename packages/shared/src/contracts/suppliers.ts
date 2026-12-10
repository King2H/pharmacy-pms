import { z } from 'zod';
import { MAX_IMPORT_ROWS, MAX_REPORTED_ISSUES, readImportTable, type ImportTable } from '../imports.js';

/**
 * Suppliers (#50, FR-PUR-1): who the pharmacy buys from. Purchase orders, goods receipts and supplier invoices
 * refer to them, so a supplier is deactivated, never deleted. Reading them needs purchasing.manage or
 * finance.manage (TIN and payment terms are commercial data); changing them needs purchasing.manage.
 */

const text = (max: number) => z.string().trim().min(1).max(max);
/** An optional text field: empty means none. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();
/** An optional field with a pattern: empty means none; spaces are kept out where `squash` says so. */
const optionalPattern = (pattern: RegExp, message: string, squash = false) =>
  z
    .string()
    .trim()
    .transform((value) => (squash ? value.replace(/\s+/g, '') : value.replace(/\s+/g, ' ')))
    .transform((value) => (value === '' ? null : value))
    .pipe(z.string().regex(pattern, message).nullable())
    .nullable();

export const SUPPLIER_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
/** An Ethiopian taxpayer identification number: ten digits. */
export const TIN_PATTERN = /^\d{10}$/;
export const PHONE_PATTERN = /^\+?\d[\d ]{5,19}$/;
export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Payment terms are whole days after the invoice; 0 is cash on delivery. */
export const MAX_PAYMENT_TERMS_DAYS = 365;

export const SupplierSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    tin: z.string().nullable(),
    licenceNo: z.string().nullable(),
    contactName: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    paymentTermsDays: z.number().int(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Supplier' });

/** `GET /suppliers`: filtered, by name, a page at a time. */
export const SupplierQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the name, code, TIN or licence number.' }),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const SupplierListResponseSchema = z
  .object({ suppliers: z.array(SupplierSchema), total: z.number().int() })
  .meta({ id: 'SupplierList' });

const supplierFields = {
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(SUPPLIER_CODE_PATTERN, 'Capital letters, digits and -, 2 to 20 characters'),
  name: text(200),
  tin: optionalPattern(TIN_PATTERN, 'Ten digits', true),
  licenceNo: optionalText(60),
  contactName: optionalText(120),
  phone: optionalPattern(PHONE_PATTERN, 'A phone number, e.g. +251 911 234567'),
  email: z
    .string()
    .trim()
    .max(200)
    .transform((value) => (value === '' ? null : value.toLowerCase()))
    .pipe(z.string().regex(EMAIL_PATTERN, 'An e-mail address').nullable())
    .nullable(),
  address: optionalText(500),
  paymentTermsDays: z.number().int().min(0).max(MAX_PAYMENT_TERMS_DAYS),
  notes: optionalText(2000),
};

/** A new supplier. Without a code it gets the next of the S00001 series. */
export const CreateSupplierRequestSchema = z.object({
  code: supplierFields.code.optional(),
  name: supplierFields.name,
  tin: supplierFields.tin.optional().default(null),
  licenceNo: supplierFields.licenceNo.optional().default(null),
  contactName: supplierFields.contactName.optional().default(null),
  phone: supplierFields.phone.optional().default(null),
  email: supplierFields.email.optional().default(null),
  address: supplierFields.address.optional().default(null),
  paymentTermsDays: supplierFields.paymentTermsDays.default(0),
  notes: supplierFields.notes.optional().default(null),
});

/** The code is fixed once created; suppliers are deactivated, never deleted. */
export const UpdateSupplierRequestSchema = z
  .object({ ...supplierFields, isActive: z.boolean() })
  .omit({ code: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export type Supplier = z.infer<typeof SupplierSchema>;
export type SupplierQuery = z.output<typeof SupplierQuerySchema>;
export type SupplierListResponse = z.infer<typeof SupplierListResponseSchema>;
export type CreateSupplierRequest = z.output<typeof CreateSupplierRequestSchema>;
export type UpdateSupplierRequest = z.output<typeof UpdateSupplierRequestSchema>;

// ── Import ───────────────────────────────────────────────────────────────────

/** The columns of the supplier import file, in the template's order. */
export const SUPPLIER_IMPORT_COLUMNS = [
  'code',
  'name',
  'tin',
  'licence_no',
  'contact_name',
  'phone',
  'email',
  'address',
  'payment_terms_days',
  'notes',
] as const;

export type SupplierImportColumn = (typeof SUPPLIER_IMPORT_COLUMNS)[number];

export const SUPPLIER_IMPORT_REQUIRED: readonly SupplierImportColumn[] = ['name'];

/** Errors stop the import; warnings are worth a look. */
export const SUPPLIER_IMPORT_ISSUE_CODES = [
  'required',
  'invalid',
  'code_taken',
  'duplicate_code',
  'name_taken',
  'duplicate_name',
  'tin_taken',
  'duplicate_tin',
  'no_tin',
] as const;

export type SupplierImportIssueCode = (typeof SUPPLIER_IMPORT_ISSUE_CODES)[number];

const cell = z.string().max(500);

export const SupplierImportRowSchema = z
  .object({
    row: z.number().int().min(1).optional().meta({ description: "The row's number in the file, for the report." }),
    ...(Object.fromEntries(SUPPLIER_IMPORT_COLUMNS.map((column) => [column, cell.optional()])) as Record<
      SupplierImportColumn,
      z.ZodOptional<typeof cell>
    >),
  })
  .meta({ id: 'SupplierImportRow' });

export const SupplierImportRequestSchema = z.object({
  fileName: z.string().trim().max(200).optional(),
  rows: z.array(SupplierImportRowSchema).min(1).max(MAX_IMPORT_ROWS),
});

export const SupplierImportIssueSchema = z
  .object({
    row: z.number().int(),
    column: z.enum(SUPPLIER_IMPORT_COLUMNS).nullable(),
    severity: z.enum(['error', 'warning']),
    code: z.enum(SUPPLIER_IMPORT_ISSUE_CODES),
    value: z.string().nullable().meta({ description: 'The cell, or what the issue names: the other row.' }),
    message: z.string(),
  })
  .meta({ id: 'SupplierImportIssue' });

export const SupplierImportReportSchema = z
  .object({
    rows: z.number().int(),
    rowsWithErrors: z.number().int(),
    rowsWithWarnings: z.number().int(),
    issues: z.array(SupplierImportIssueSchema).meta({ description: `Errors first, at most ${MAX_REPORTED_ISSUES}.` }),
    moreIssues: z.number().int().meta({ description: 'Issues not listed.' }),
  })
  .meta({ id: 'SupplierImportReport' });

export const SupplierImportResultSchema = z.object({ imported: z.number().int() }).meta({ id: 'SupplierImportResult' });

export type SupplierImportRow = z.infer<typeof SupplierImportRowSchema>;
export type SupplierImportRequest = z.output<typeof SupplierImportRequestSchema>;
export type SupplierImportIssue = z.infer<typeof SupplierImportIssueSchema>;
export type SupplierImportReport = z.infer<typeof SupplierImportReportSchema>;
export type SupplierImportResult = z.infer<typeof SupplierImportResultSchema>;

/** A sheet's cells, header row first, as supplier import rows (see `readImportTable`). */
export const supplierRowsFromTable = (table: readonly (readonly string[])[]): ImportTable<SupplierImportColumn> =>
  readImportTable(table, SUPPLIER_IMPORT_COLUMNS, SUPPLIER_IMPORT_REQUIRED);
