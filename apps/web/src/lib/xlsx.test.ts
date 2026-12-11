/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { readXlsx, writeXlsx } from './xlsx.js';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name));

const EXPECTED = [
  ['Brand name', 'Strength', 'Barcode', '', 'Category', 'Controlled'],
  ['Amoxil', '500', '5012345678900', '', 'መድኃኒት', 'FALSE'],
  ['Calpol', '0.5', '', '', 'Medicine', 'TRUE'],
  [],
  ['Row after a gap', '', '', '', '', 'last'],
];

describe('Excel workbooks', () => {
  it('reads the first sheet with inline strings, numbers in full, booleans and gaps', () => {
    expect(readXlsx(fixture('products.xlsx'))).toEqual(EXPECTED);
  });

  it('reads shared and rich-text strings as Excel writes them, without phonetic hints', () => {
    // An ArrayBuffer of its own, as File.arrayBuffer() gives one.
    const data = new Uint8Array(fixture('shared-strings.xlsx')).buffer;
    expect(readXlsx(data)).toEqual(EXPECTED);
  });

  it('refuses a file that is not a workbook', () => {
    expect(() => readXlsx(zipSync({ 'a.txt': strToU8('a') }))).toThrow('Not an Excel workbook');
    const noSheet = unzipSync(writeXlsx([{ name: 'A', rows: [['x']] }]));
    delete noSheet['xl/worksheets/sheet1.xml'];
    expect(() => readXlsx(zipSync(noSheet))).toThrow('Not an Excel workbook');
    expect(() => readXlsx(strToU8('brand_name,category'))).toThrow();
  });

  it('writes text workbooks it reads back, escaped, with many columns', () => {
    const header = Array.from({ length: 30 }, (_, i) => `col <${i}> & "x"`);
    const rows = [header, ['0012', 'ኪኒን', ' spaced ']];
    const workbook = writeXlsx([
      { name: 'Products & more', rows, widths: [10] },
      { name: 'Help', rows: [['Column', 'What']] },
    ]);
    expect(readXlsx(workbook)).toEqual(rows);
    const sheet = new TextDecoder().decode(unzipSync(workbook)['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('r="AD1"');
    expect(sheet).toContain('<col min="1" max="1" width="10" style="1" customWidth="1"/>');
  });

  it('writes number columns as numbers below the header, and anything else in them as text', () => {
    const rows = [
      ['Product', 'Value'],
      ['Amoxil', '175.0000'],
      ['Total', '-2'],
      ['Note', 'n/a'],
    ];
    const workbook = writeXlsx([{ name: 'Valuation', rows, numberColumns: [1] }]);
    expect(readXlsx(workbook)).toEqual(rows);
    const sheet = new TextDecoder().decode(unzipSync(workbook)['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="B2" s="0"><v>175.0000</v></c>');
    expect(sheet).toContain('<c r="B3" s="0"><v>-2</v></c>');
    expect(sheet).toContain('<c r="B1" s="2" t="inlineStr">');
    expect(sheet).toContain('<c r="B4" s="1" t="inlineStr">');
  });
});
