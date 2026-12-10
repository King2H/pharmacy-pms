import {
  CreateSupplierRequestSchema,
  importSummary,
  searchKey,
  type SupplierImportColumn,
  type SupplierImportIssue,
  type SupplierImportIssueCode,
  type SupplierImportReport,
  type SupplierImportRow,
} from '@pms/shared';
import type { NewSupplier } from './suppliers.repository.js';

/** What the suppliers already hold that the rows are checked against. */
export interface SupplierLookups {
  codes: ReadonlySet<string>;
  /** Names by search key: "ETHIO pharma" and "Ethio Pharma" are one supplier. */
  names: ReadonlySet<string>;
  tins: ReadonlySet<string>;
}

/** A supplier to insert; without a code it gets the next of the series. */
export type PlannedSupplier = Omit<NewSupplier, 'code'> & { code: string | null };

export interface SupplierImportPlan {
  report: SupplierImportReport;
  suppliers: PlannedSupplier[];
}

const MESSAGES: Record<SupplierImportIssueCode, string> = {
  required: 'Required',
  invalid: 'Not a valid value',
  code_taken: 'A supplier with this code already exists',
  duplicate_code: 'The same code is on another row',
  name_taken: 'A supplier with this name already exists',
  duplicate_name: 'The same name is on another row',
  tin_taken: 'A supplier with this TIN already exists',
  duplicate_tin: 'The same TIN is on another row',
  no_tin: 'No TIN: needed for withholding and tax reports',
};

const WARNINGS = new Set<SupplierImportIssueCode>(['no_tin']);

/** The field of the supplier contract each column is checked with, so an import obeys the same rules as the form. */
const FIELDS = {
  code: 'code',
  name: 'name',
  tin: 'tin',
  licence_no: 'licenceNo',
  contact_name: 'contactName',
  phone: 'phone',
  email: 'email',
  address: 'address',
  notes: 'notes',
} as const satisfies Partial<Record<SupplierImportColumn, keyof typeof CreateSupplierRequestSchema.shape>>;

const DAYS = /^\d{1,3}$/;

/** Reads every row against the suppliers that exist: the report, and the suppliers to insert if no row has an error. */
export function planSupplierImport(rows: readonly SupplierImportRow[], lookups: SupplierLookups): SupplierImportPlan {
  const issues: SupplierImportIssue[] = [];
  const suppliers: PlannedSupplier[] = [];
  const seen = { code: new Map<string, number>(), name: new Map<string, number>(), tin: new Map<string, number>() };

  rows.forEach((cells, index) => {
    const row = cells.row ?? index + 2;
    const report = (column: SupplierImportColumn, code: SupplierImportIssueCode, value: string | null = null) =>
      issues.push({
        row,
        column,
        severity: WARNINGS.has(code) ? 'warning' : 'error',
        code,
        value,
        message: MESSAGES[code],
      });

    const values: Partial<Record<keyof typeof FIELDS, string | null>> = {};
    let valid = true;
    for (const [column, field] of Object.entries(FIELDS) as [
      keyof typeof FIELDS,
      (typeof FIELDS)[keyof typeof FIELDS],
    ][]) {
      const cell = cells[column]?.trim() ?? '';
      if (cell === '') {
        if (column === 'name') {
          report(column, 'required');
          valid = false;
        }
        values[column] = null;
        continue;
      }
      const parsed = CreateSupplierRequestSchema.shape[field].safeParse(cell);
      if (!parsed.success) {
        report(column, 'invalid', cell);
        valid = false;
      } else values[column] = (parsed.data as string | null | undefined) ?? null;
    }

    const daysCell = cells.payment_terms_days?.trim() ?? '';
    const days = daysCell === '' ? 0 : DAYS.test(daysCell) ? Number(daysCell) : NaN;
    if (!CreateSupplierRequestSchema.shape.paymentTermsDays.safeParse(days).success) {
      report('payment_terms_days', 'invalid', daysCell);
      valid = false;
    }

    const unique = (
      column: 'code' | 'name' | 'tin',
      key: string | null,
      existing: ReadonlySet<string>,
      takenCode: SupplierImportIssueCode,
      duplicateCode: SupplierImportIssueCode,
    ) => {
      if (key === null) return;
      if (existing.has(key)) {
        report(column, takenCode, values[column] ?? null);
        valid = false;
      }
      const earlier = seen[column].get(key);
      if (earlier !== undefined) {
        report(column, duplicateCode, String(earlier));
        valid = false;
      } else seen[column].set(key, row);
    };
    unique('code', values.code ?? null, lookups.codes, 'code_taken', 'duplicate_code');
    unique('name', values.name ? searchKey(values.name) : null, lookups.names, 'name_taken', 'duplicate_name');
    unique('tin', values.tin ?? null, lookups.tins, 'tin_taken', 'duplicate_tin');
    if (values.name && !values.tin && !cells.tin?.trim()) report('tin', 'no_tin');

    if (valid) {
      suppliers.push({
        code: values.code ?? null,
        name: values.name as string,
        tin: values.tin ?? null,
        licenceNo: values.licence_no ?? null,
        contactName: values.contact_name ?? null,
        phone: values.phone ?? null,
        email: values.email ?? null,
        address: values.address ?? null,
        paymentTermsDays: days,
        notes: values.notes ?? null,
      });
    }
  });

  const report = importSummary(rows.length, issues);
  return { report, suppliers: report.rowsWithErrors === 0 ? suppliers : [] };
}
