import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv.js';

describe('CSV', () => {
  it('reads quoted fields with separators, quotes and line breaks, and drops a byte-order mark', () => {
    expect(parseCsv('﻿code,brand_name\r\nP1,"Amoxil, 500 ""forte"""\r\nP2,"two\nlines"\r\n')).toEqual([
      ['code', 'brand_name'],
      ['P1', 'Amoxil, 500 "forte"'],
      ['P2', 'two\nlines'],
    ]);
  });

  it("uses the header's separator: semicolons and tabs as Excel writes them", () => {
    expect(parseCsv('a;b\n1,5;x')).toEqual([
      ['a', 'b'],
      ['1,5', 'x'],
    ]);
    expect(parseCsv('a\tb\r1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('single')).toEqual([['single']]);
  });

  it('keeps empty fields, and has no row for a missing last line', () => {
    expect(parseCsv('a,,c\n,\n')).toEqual([
      ['a', '', 'c'],
      ['', ''],
    ]);
    expect(parseCsv('')).toEqual([]);
  });

  it('writes what it reads', () => {
    const rows = [
      ['code', 'name'],
      ['P1', 'Amoxil, "500"'],
      ['P2', 'አሞክሲል\nline'],
    ];
    expect(toCsv(rows)).toBe('code,name\r\nP1,"Amoxil, ""500"""\r\nP2,"አሞክሲል\nline"\r\n');
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});
