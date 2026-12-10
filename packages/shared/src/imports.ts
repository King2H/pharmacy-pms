/**
 * What every import from CSV or Excel shares (G31; products #42, suppliers #50): the client reads the file into
 * rows of text by column, the API checks every row (a dry run that writes nothing) and imports all of them in one
 * transaction, or none. Each import names its own columns, rules and issue codes.
 */

/** At most this many rows in one import; a larger list is split into several files. */
export const MAX_IMPORT_ROWS = 20_000;

/** At most this many issues are listed in a report; the counts cover all of them. */
export const MAX_REPORTED_ISSUES = 1_000;

/** A header as typed: "Brand name", "brand-name" and "BRAND_NAME" are all brand_name. */
export const importHeaderKey = (header: string) =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/** One row of an import file: its number in the file and its non-empty cells by column. */
export type ImportRow<C extends string> = { row?: number } & Partial<Record<C, string>>;

export interface ImportTable<C extends string = string> {
  rows: ImportRow<C>[];
  /** Headers that are not import columns: their cells are left out. */
  unknownColumns: string[];
  /** Required columns the file does not have. */
  missingColumns: C[];
}

/**
 * A sheet's cells, header row first, as import rows: cells trimmed, empty cells and blank rows left out, each
 * row numbered as in the file.
 */
export function readImportTable<C extends string>(
  table: readonly (readonly string[])[],
  columns: readonly C[],
  required: readonly C[],
): ImportTable<C> {
  const [header = [], ...body] = table;
  const known = new Set<string>(columns);
  const byPosition = header.map((name) => {
    const key = importHeaderKey(name);
    return known.has(key) ? (key as C) : null;
  });
  const rows: ImportRow<C>[] = [];
  body.forEach((cells, index) => {
    const row = { row: index + 2 } as ImportRow<C>;
    cells.forEach((value, i) => {
      const column = byPosition[i];
      const text = value.trim();
      if (column && text !== '' && row[column] === undefined) (row as Record<C, string>)[column] = text;
    });
    if (Object.keys(row).length > 1) rows.push(row);
  });
  return {
    rows,
    unknownColumns: header.filter((name, i) => byPosition[i] === null && name.trim() !== ''),
    missingColumns: required.filter((column) => !byPosition.includes(column)),
  };
}

/** An issue as every import reports it. */
export interface ImportIssueOf<C extends string, K extends string> {
  row: number;
  column: C | null;
  severity: 'error' | 'warning';
  code: K;
  value: string | null;
  message: string;
}

/** The counts and the listed issues of a report: errors first, at most MAX_REPORTED_ISSUES. */
export function importSummary<I extends { row: number; severity: 'error' | 'warning' }>(
  rows: number,
  issues: readonly I[],
) {
  const rowsWith = (severity: I['severity']) =>
    new Set(issues.filter((issue) => issue.severity === severity).map((issue) => issue.row)).size;
  const sorted = [
    ...issues.filter((issue) => issue.severity === 'error'),
    ...issues.filter((issue) => issue.severity === 'warning'),
  ];
  return {
    rows,
    rowsWithErrors: rowsWith('error'),
    rowsWithWarnings: rowsWith('warning'),
    issues: sorted.slice(0, MAX_REPORTED_ISSUES),
    moreIssues: Math.max(0, sorted.length - MAX_REPORTED_ISSUES),
  };
}
