import {
  ATC_CODE_PATTERN,
  CONTROLLED_SCHEDULES,
  MAX_REPORTED_ISSUES,
  PRODUCT_CODE_PATTERN,
  STRENGTH_UNITS,
  TAX_CATEGORIES,
  productRuleIssues,
  searchKey,
  type ControlledSchedule,
  type ImportIssue,
  type ImportIssueCode,
  type ProductClass,
  type ProductImportColumn,
  type ProductImportReport,
  type ProductImportRow,
  type ProductReferenceField,
  type StrengthUnit,
  type TaxCategory,
} from '@pms/shared';

/**
 * The rules of a product import (#42), as pure functions: each row of the file is read into a product, against
 * what the catalogue already holds (the lookups), and every problem is reported by row and column. Nothing here
 * reads or writes the database; the service loads the lookups and writes the result.
 */

export interface KnownEntry {
  id: string;
  isActive: boolean;
}

export interface ImportLookups {
  /** Generics by the search key of their INN. */
  generics: Map<string, KnownEntry & { atcCode: string | null }>;
  /** Each reference list's entries by the search key of their code, English name and Amharic name. */
  references: Record<ProductReferenceField, Map<string, KnownEntry>>;
  /** The internal codes of products that exist. */
  existingCodes: Set<string>;
  /** Existing products by their similarity key (see similarityKey), to the code of one of them. */
  existingProducts: Map<string, string>;
  /**
   * The new generics and manufacturers that may be created, by search key: every one in a dry run, only the
   * confirmed ones in an import.
   */
  creatable: { generics: Set<string> | 'any'; manufacturers: Set<string> | 'any' };
}

/** A reference to an entry that exists, or to one the import creates (by its search key). */
export type EntryRef = { id: string } | { create: string } | null;

export interface PlannedProduct {
  row: number;
  internalCode: string | null;
  brandName: string;
  generic: EntryRef;
  strengthValue: string | null;
  strengthUnit: StrengthUnit | null;
  strengthText: string | null;
  dosageFormId: string | null;
  routeId: string | null;
  categoryId: string;
  therapeuticClassId: string | null;
  manufacturer: EntryRef;
  countryId: string | null;
  storageConditionId: string | null;
  productClass: ProductClass;
  controlledSchedule: ControlledSchedule | null;
  taxCategory: TaxCategory;
  efdaRegNo: string | null;
}

export interface NewEntry {
  key: string;
  name: string;
}

export interface ImportPlan {
  report: ProductImportReport;
  /** The products to insert, when no row has an error. */
  products: PlannedProduct[];
  newGenerics: (NewEntry & { atcCode: string | null })[];
  newManufacturers: NewEntry[];
}

/** The reference column of the file for each reference field of a product, except the manufacturer. */
const REFERENCE_COLUMNS = {
  dosageFormId: 'dosage_form',
  routeId: 'route',
  categoryId: 'category',
  therapeuticClassId: 'therapeutic_class',
  countryId: 'country',
  storageConditionId: 'storage_condition',
} as const satisfies Record<Exclude<ProductReferenceField, 'manufacturerId'>, ProductImportColumn>;

const PRODUCT_CLASS_NAMES: Record<string, ProductClass> = {
  otc: 'otc',
  'over the counter': 'otc',
  rx: 'rx',
  pom: 'rx',
  prescription: 'rx',
  'prescription only': 'rx',
  controlled: 'controlled',
};

const RULE_COLUMNS: Record<string, ProductImportColumn> = {
  strengthValue: 'strength',
  strengthUnit: 'strength_unit',
  strengthText: 'strength_text',
  controlledSchedule: 'controlled_schedule',
};

const STRENGTH_VALUE = /^\d{1,10}(\.\d{1,4})?$/;
const unitKey = (text: string) => text.replace(/\s+/g, '').toLowerCase();
const UNITS = new Map(STRENGTH_UNITS.map((unit) => [unitKey(unit), unit]));
/** A word key: lower case, with spaces, _ and - alike. */
const wordKey = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

/** A decimal without trailing zeros, so "500", "500.0" and "500,00" are one strength. */
const decimal = (value: string) => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/**
 * What makes two products look like the same one: brand, strength and dosage form. Two rows (or a row and an
 * existing product) with the same key are reported as a warning: they may be one product entered twice.
 */
export function similarityKey(product: {
  brandName: string;
  strengthValue: string | null;
  strengthUnit: string | null;
  strengthText: string | null;
  dosageFormId: string | null;
}): string {
  return [
    searchKey(product.brandName),
    product.strengthValue === null ? '' : decimal(product.strengthValue),
    product.strengthUnit ?? '',
    searchKey(product.strengthText ?? ''),
    product.dosageFormId ?? '',
  ].join('|');
}

const MESSAGES: Record<ImportIssueCode, string> = {
  required: 'Required',
  invalid: 'Not a valid value',
  not_found: 'No such entry in the reference lists',
  inactive: 'This entry is inactive',
  code_taken: 'A product with this code already exists',
  duplicate_code: 'The same code is on another row',
  strength_needs_unit: 'Give the strength with its unit',
  single_or_combination: 'Give a single strength or a combination, not both',
  schedule_required: 'A controlled medicine needs its schedule',
  schedule_not_allowed: 'Only a controlled medicine has a schedule',
  will_create: 'Not known yet: it will be created',
  similar_product: 'Looks like a product that exists',
  duplicate_row: 'Looks like another row of the file',
  atc_differs: 'The generic exists with another ATC code',
};

const ERRORS = new Set<ImportIssueCode>([
  'required',
  'invalid',
  'not_found',
  'inactive',
  'code_taken',
  'duplicate_code',
  'strength_needs_unit',
  'single_or_combination',
  'schedule_required',
  'schedule_not_allowed',
]);

/** Reads every row against the lookups: the report, and the products to insert if no row has an error. */
export function planImport(rows: readonly ProductImportRow[], lookups: ImportLookups): ImportPlan {
  const issues: ImportIssue[] = [];
  const products: PlannedProduct[] = [];
  const newGenerics = new Map<string, NewEntry & { atcCode: string | null }>();
  const newManufacturers = new Map<string, NewEntry>();
  const codeRows = new Map<string, number>();
  const similarRows = new Map<string, number>();
  const warnedGenerics = new Set<string>();

  rows.forEach((cells, index) => {
    const row = cells.row ?? index + 2;
    const rowIssues: ImportIssue[] = [];
    const report = (column: ProductImportColumn | null, code: ImportIssueCode, value: string | null = null) => {
      rowIssues.push({
        row,
        column,
        severity: ERRORS.has(code) ? 'error' : 'warning',
        code,
        value,
        message: MESSAGES[code],
      });
    };
    const text = (column: ProductImportColumn) => {
      const value = cells[column]?.trim();
      return value ? value : null;
    };
    const limited = (column: ProductImportColumn, max: number) => {
      const value = text(column);
      if (value !== null && value.length > max) {
        report(column, 'invalid', value);
        return null;
      }
      return value;
    };
    const required = (column: ProductImportColumn) => {
      const value = text(column);
      if (value === null) report(column, 'required');
      return value;
    };
    const known = (column: ProductImportColumn, entries: Map<string, KnownEntry>) => {
      const value = text(column);
      if (value === null) return null;
      const entry = entries.get(searchKey(value));
      if (!entry) report(column, 'not_found', value);
      else if (!entry.isActive) report(column, 'inactive', value);
      return entry?.isActive ? entry.id : null;
    };

    // Code: unique in the catalogue and in the file.
    let internalCode = text('internal_code')?.toUpperCase() ?? null;
    if (internalCode !== null) {
      if (!PRODUCT_CODE_PATTERN.test(internalCode)) {
        report('internal_code', 'invalid', internalCode);
        internalCode = null;
      } else if (lookups.existingCodes.has(internalCode)) report('internal_code', 'code_taken', internalCode);
      else if (codeRows.has(internalCode))
        report('internal_code', 'duplicate_code', String(codeRows.get(internalCode)));
      else codeRows.set(internalCode, row);
    }

    const brandName = required('brand_name') === null ? null : limited('brand_name', 200);

    // Generic, by INN; a new one is created only if allowed, with the ATC code of its first row.
    let generic: EntryRef = null;
    const innName = limited('generic', 200);
    let atcCode = text('atc_code')?.toUpperCase() ?? null;
    if (atcCode !== null && !ATC_CODE_PATTERN.test(atcCode)) {
      report('atc_code', 'invalid', atcCode);
      atcCode = null;
    }
    if (innName !== null) {
      const key = searchKey(innName);
      const existing = lookups.generics.get(key);
      if (existing) {
        if (!existing.isActive) report('generic', 'inactive', innName);
        else generic = { id: existing.id };
        if (atcCode !== null && existing.atcCode !== atcCode && !warnedGenerics.has(key)) {
          warnedGenerics.add(key);
          report('atc_code', 'atc_differs', existing.atcCode);
        }
      } else if (allowed(lookups.creatable.generics, key)) {
        generic = { create: key };
        const entry = newGenerics.get(key);
        if (!entry) {
          newGenerics.set(key, { key, name: innName, atcCode });
          report('generic', 'will_create', innName);
        } else if (entry.atcCode === null) entry.atcCode = atcCode;
      } else report('generic', 'not_found', innName);
    }

    // Strength: "500" with its unit, or "500 mg" in one cell; a decimal comma is read as a point.
    let strengthValue: string | null = null;
    let strengthUnit: StrengthUnit | null = null;
    const strength = text('strength');
    let unitText = text('strength_unit');
    if (strength !== null) {
      const match = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(strength);
      const value = match?.[1]?.replace(',', '.');
      if (match && value && STRENGTH_VALUE.test(value) && Number(value) > 0) {
        strengthValue = decimal(value);
        if (match[2] && unitText === null) unitText = match[2];
        else if (match[2] && unitKey(match[2]) !== unitKey(unitText ?? '')) report('strength', 'invalid', strength);
      } else report('strength', 'invalid', strength);
    }
    if (unitText !== null) {
      strengthUnit = UNITS.get(unitKey(unitText)) ?? null;
      if (strengthUnit === null) report('strength_unit', 'invalid', unitText);
    }
    const strengthText = limited('strength_text', 200);

    const references = Object.fromEntries(
      Object.entries(REFERENCE_COLUMNS).map(([field, column]) => [
        field,
        known(column, lookups.references[field as ProductReferenceField]),
      ]),
    ) as Record<keyof typeof REFERENCE_COLUMNS, string | null>;
    if (text('category') === null) report('category', 'required');

    // Manufacturer: like a generic, a new one is created only if allowed.
    let manufacturer: EntryRef = null;
    const manufacturerName = limited('manufacturer', 120);
    if (manufacturerName !== null) {
      const key = searchKey(manufacturerName);
      const existing = lookups.references.manufacturerId.get(key);
      if (existing) {
        if (existing.isActive) manufacturer = { id: existing.id };
        else report('manufacturer', 'inactive', manufacturerName);
      } else if (allowed(lookups.creatable.manufacturers, key)) {
        manufacturer = { create: key };
        if (!newManufacturers.has(key)) {
          newManufacturers.set(key, { key, name: manufacturerName });
          report('manufacturer', 'will_create', manufacturerName);
        }
      } else report('manufacturer', 'not_found', manufacturerName);
    }

    const classText = required('product_class');
    const productClass = classText === null ? undefined : PRODUCT_CLASS_NAMES[wordKey(classText)];
    if (classText !== null && productClass === undefined) report('product_class', 'invalid', classText);

    const scheduleText = text('controlled_schedule');
    const controlledSchedule = scheduleText === null ? null : oneOf(CONTROLLED_SCHEDULES, scheduleText);
    if (scheduleText !== null && controlledSchedule === null) report('controlled_schedule', 'invalid', scheduleText);

    const taxText = text('tax_category');
    const taxCategory = taxText === null ? 'standard' : oneOf(TAX_CATEGORIES, taxText);
    if (taxText !== null && taxCategory === null) report('tax_category', 'invalid', taxText);

    const efdaRegNo = limited('efda_reg_no', 60);

    const hasErrors = () => rowIssues.some((issue) => issue.severity === 'error');
    if (!hasErrors() && productClass !== undefined) {
      for (const rule of productRuleIssues({
        strengthValue,
        strengthUnit,
        strengthText,
        productClass,
        controlledSchedule,
      })) {
        report(RULE_COLUMNS[rule.path[0] as string] ?? null, rule.rule);
      }
    }

    if (!hasErrors()) {
      const product: PlannedProduct = {
        row,
        internalCode,
        brandName: brandName as string,
        generic,
        strengthValue,
        strengthUnit,
        strengthText,
        ...references,
        categoryId: references.categoryId as string,
        manufacturer,
        productClass: productClass as ProductClass,
        controlledSchedule,
        taxCategory: taxCategory as TaxCategory,
        efdaRegNo,
      };
      const key = similarityKey(product);
      const existing = lookups.existingProducts.get(key);
      if (existing) report('brand_name', 'similar_product', existing);
      const earlier = similarRows.get(key);
      if (earlier !== undefined) report('brand_name', 'duplicate_row', String(earlier));
      else similarRows.set(key, row);
      products.push(product);
    }
    issues.push(...rowIssues);
  });

  const rowsWith = (severity: ImportIssue['severity']) =>
    new Set(issues.filter((issue) => issue.severity === severity).map((issue) => issue.row)).size;
  const rowsWithErrors = rowsWith('error');
  const sorted = [
    ...issues.filter((issue) => issue.severity === 'error'),
    ...issues.filter((issue) => issue.severity === 'warning'),
  ];
  return {
    report: {
      rows: rows.length,
      rowsWithErrors,
      rowsWithWarnings: rowsWith('warning'),
      issues: sorted.slice(0, MAX_REPORTED_ISSUES),
      moreIssues: Math.max(0, sorted.length - MAX_REPORTED_ISSUES),
      toCreate: {
        generics: [...newGenerics.values()].map((entry) => entry.name),
        manufacturers: [...newManufacturers.values()].map((entry) => entry.name),
      },
    },
    products: rowsWithErrors === 0 ? products : [],
    newGenerics: [...newGenerics.values()],
    newManufacturers: [...newManufacturers.values()],
  };
}

const allowed = (creatable: Set<string> | 'any', key: string) => creatable === 'any' || creatable.has(key);

function oneOf<T extends string>(values: readonly T[], text: string): T | null {
  const key = wordKey(text).replace(/ /g, '_');
  return values.find((value) => value === key) ?? null;
}

/** Each entry under the search keys of its code and names; an active entry wins over an inactive one. */
export function entriesByName(
  entries: readonly (KnownEntry & { code: string; names: readonly string[] })[],
): Map<string, KnownEntry> {
  const map = new Map<string, KnownEntry>();
  for (const entry of [...entries].sort((a, b) => Number(a.isActive) - Number(b.isActive))) {
    for (const name of [entry.code, ...entry.names])
      map.set(searchKey(name), { id: entry.id, isActive: entry.isActive });
  }
  return map;
}

/**
 * A code for a new reference entry from its name: lower-case letters, digits and _, starting with a letter
 * (`mfr` when the name has none, as an Amharic one), and not one of the codes taken.
 */
export function entryCode(name: string, taken: Set<string>): string {
  const base =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^[^a-z]+|_+$/g, '')
      .slice(0, 34) || 'mfr';
  const code = base.length >= 2 ? base : `mfr_${base}`;
  let candidate = code;
  for (let n = 2; taken.has(candidate); n++) candidate = `${code}_${n}`;
  taken.add(candidate);
  return candidate;
}
