import { z } from 'zod';
import { PRODUCT_RULES } from './products.js';

/**
 * Product import (#42, FR-PRD-7): a pharmacy's existing product list, from CSV or Excel. The client reads the file
 * into rows of text by column; the API checks every row (a dry run that writes nothing) and imports all of them
 * in one transaction, or none. Generics and manufacturers that are not known yet are created only when the
 * request names them, as the dry run's report listed them.
 */

/** The columns of the import file, in the template's order. Headers are matched in any letter case. */
export const PRODUCT_IMPORT_COLUMNS = [
  'internal_code',
  'brand_name',
  'generic',
  'atc_code',
  'strength',
  'strength_unit',
  'strength_text',
  'dosage_form',
  'route',
  'category',
  'therapeutic_class',
  'manufacturer',
  'country',
  'storage_condition',
  'product_class',
  'controlled_schedule',
  'tax_category',
  'efda_reg_no',
] as const;

export type ProductImportColumn = (typeof PRODUCT_IMPORT_COLUMNS)[number];

export const PRODUCT_IMPORT_REQUIRED: readonly ProductImportColumn[] = ['brand_name', 'category', 'product_class'];

/** At most this many rows in one import; a larger list is split into several files. */
export const MAX_IMPORT_ROWS = 20_000;

/** At most this many issues are listed in a report; the counts cover all of them. */
export const MAX_REPORTED_ISSUES = 1_000;

const cell = z.string().max(500);

export const ProductImportRowSchema = z
  .object({
    row: z.number().int().min(1).optional().meta({ description: "The row's number in the file, for the report." }),
    ...(Object.fromEntries(PRODUCT_IMPORT_COLUMNS.map((column) => [column, cell.optional()])) as Record<
      ProductImportColumn,
      z.ZodOptional<typeof cell>
    >),
  })
  .meta({ id: 'ProductImportRow' });

const names = z.array(z.string().trim().min(1).max(200)).max(MAX_IMPORT_ROWS);

export const ProductImportRequestSchema = z.object({
  fileName: z.string().trim().max(200).optional(),
  rows: z.array(ProductImportRowSchema).min(1).max(MAX_IMPORT_ROWS),
  create: z
    .object({ generics: names.default([]), manufacturers: names.default([]) })
    .default({ generics: [], manufacturers: [] })
    .meta({ description: 'The new generics and manufacturers to create, as the dry run listed them in `toCreate`.' }),
});

/** What is wrong with a cell (errors) or worth a look (warnings). */
export const IMPORT_ISSUE_CODES = [
  'required',
  'invalid',
  'not_found',
  'inactive',
  'code_taken',
  'duplicate_code',
  ...PRODUCT_RULES,
  'will_create',
  'similar_product',
  'duplicate_row',
  'atc_differs',
] as const;

export type ImportIssueCode = (typeof IMPORT_ISSUE_CODES)[number];

export const ImportIssueSchema = z
  .object({
    row: z.number().int(),
    column: z.enum(PRODUCT_IMPORT_COLUMNS).nullable(),
    severity: z.enum(['error', 'warning']),
    code: z.enum(IMPORT_ISSUE_CODES),
    value: z
      .string()
      .nullable()
      .meta({ description: 'The cell, or what the issue names: the other row, the similar product, the ATC code.' }),
    message: z.string(),
  })
  .meta({ id: 'ImportIssue' });

export const ProductImportReportSchema = z
  .object({
    rows: z.number().int(),
    rowsWithErrors: z.number().int(),
    rowsWithWarnings: z.number().int(),
    issues: z.array(ImportIssueSchema).meta({ description: `Errors first, at most ${MAX_REPORTED_ISSUES}.` }),
    moreIssues: z.number().int().meta({ description: 'Issues not listed.' }),
    toCreate: z.object({ generics: z.array(z.string()), manufacturers: z.array(z.string()) }),
  })
  .meta({ id: 'ProductImportReport' });

export const ProductImportResultSchema = z
  .object({
    imported: z.number().int(),
    createdGenerics: z.number().int(),
    createdManufacturers: z.number().int(),
  })
  .meta({ id: 'ProductImportResult' });

export type ProductImportRow = z.infer<typeof ProductImportRowSchema>;
export type ProductImportRequest = z.output<typeof ProductImportRequestSchema>;
export type ImportIssue = z.infer<typeof ImportIssueSchema>;
export type ProductImportReport = z.infer<typeof ProductImportReportSchema>;
export type ProductImportResult = z.infer<typeof ProductImportResultSchema>;

/** A header as typed: "Brand name", "brand-name" and "BRAND_NAME" are all brand_name. */
export const importHeaderKey = (header: string) =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

export interface ImportTable {
  rows: ProductImportRow[];
  /** Headers that are not import columns: their cells are left out. */
  unknownColumns: string[];
  /** Required columns the file does not have. */
  missingColumns: ProductImportColumn[];
}

/**
 * A sheet's cells, header row first, as import rows: cells trimmed, empty cells and blank rows left out, each
 * row numbered as in the file.
 */
export function importRowsFromTable(table: readonly (readonly string[])[]): ImportTable {
  const [header = [], ...body] = table;
  const known = new Set<string>(PRODUCT_IMPORT_COLUMNS);
  const columns = header.map((name) => {
    const key = importHeaderKey(name);
    return known.has(key) ? (key as ProductImportColumn) : null;
  });
  const rows: ProductImportRow[] = [];
  body.forEach((cells, index) => {
    const row: ProductImportRow = { row: index + 2 };
    cells.forEach((value, i) => {
      const column = columns[i];
      const text = value.trim();
      if (column && text !== '' && row[column] === undefined) row[column] = text;
    });
    if (Object.keys(row).length > 1) rows.push(row);
  });
  return {
    rows,
    unknownColumns: header.filter((name, i) => columns[i] === null && name.trim() !== ''),
    missingColumns: PRODUCT_IMPORT_REQUIRED.filter((column) => !columns.includes(column)),
  };
}
