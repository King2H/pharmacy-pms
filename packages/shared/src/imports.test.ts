import { describe, expect, it } from 'vitest';
import { importSummary, MAX_REPORTED_ISSUES, readImportTable } from './imports.js';

describe('readImportTable', () => {
  it('reads the columns it is given, in any order and letter case', () => {
    const table = readImportTable(
      [
        ['Name', 'Colour', 'code'],
        ['Abc', 'red', 'A1'],
        ['', '', ''],
      ],
      ['code', 'name'] as const,
      ['name'] as const,
    );
    expect(table).toEqual({
      rows: [{ row: 2, name: 'Abc', code: 'A1' }],
      unknownColumns: ['Colour'],
      missingColumns: [],
    });
    expect(readImportTable([['code']], ['code', 'name'], ['name']).missingColumns).toEqual(['name']);
    expect(readImportTable([], ['code'], ['code'])).toEqual({ rows: [], unknownColumns: [], missingColumns: ['code'] });
  });
});

describe('importSummary', () => {
  const issue = (row: number, severity: 'error' | 'warning') => ({ row, severity });

  it('counts rows, not issues, and lists errors first', () => {
    const summary = importSummary(5, [issue(2, 'warning'), issue(3, 'error'), issue(3, 'error'), issue(4, 'warning')]);
    expect(summary).toEqual({
      rows: 5,
      rowsWithErrors: 1,
      rowsWithWarnings: 2,
      issues: [issue(3, 'error'), issue(3, 'error'), issue(2, 'warning'), issue(4, 'warning')],
      moreIssues: 0,
    });
  });

  it('lists at most MAX_REPORTED_ISSUES and counts the rest', () => {
    const many = Array.from({ length: MAX_REPORTED_ISSUES + 3 }, (_, i) => issue(i + 2, 'error'));
    const summary = importSummary(many.length, many);
    expect(summary.issues).toHaveLength(MAX_REPORTED_ISSUES);
    expect(summary.moreIssues).toBe(3);
    expect(summary.rowsWithErrors).toBe(many.length);
  });
});
