import { describe, expect, it } from 'vitest';
import { importHeaderKey, MAX_IMPORT_ROWS } from '../imports.js';
import { importRowsFromTable, ProductImportRequestSchema, ProductImportRowSchema } from './productImport.js';

describe('Product import rows', () => {
  it('matches headers in any case and spelling, numbers rows as in the file and skips blank ones', () => {
    expect(importHeaderKey(' Brand Name ')).toBe('brand_name');
    expect(importHeaderKey('PRODUCT-CLASS')).toBe('product_class');
    const table = importRowsFromTable([
      ['Brand name', 'Category', 'Product class', 'Price', ''],
      [' Amoxil ', 'medicine', 'rx', '12.50', ''],
      ['', ' ', '', '', ''],
      ['Panadol', 'medicine', 'otc'],
    ]);
    expect(table).toEqual({
      rows: [
        { row: 2, brand_name: 'Amoxil', category: 'medicine', product_class: 'rx' },
        { row: 4, brand_name: 'Panadol', category: 'medicine', product_class: 'otc' },
      ],
      unknownColumns: ['Price'],
      missingColumns: [],
    });
  });

  it('names the required columns a file lacks, and takes the first of two columns with one name', () => {
    expect(importRowsFromTable([]).missingColumns).toEqual(['brand_name', 'category', 'product_class']);
    const table = importRowsFromTable([
      ['brand_name', 'brand_name'],
      ['A', 'B'],
    ]);
    expect(table.rows).toEqual([{ row: 2, brand_name: 'A' }]);
    expect(table.missingColumns).toEqual(['category', 'product_class']);
  });

  it('accepts text cells only, and between 1 and MAX_IMPORT_ROWS rows', () => {
    expect(ProductImportRowSchema.safeParse({ brand_name: 5 }).success).toBe(false);
    expect(ProductImportRequestSchema.safeParse({ rows: [] }).success).toBe(false);
    expect(ProductImportRequestSchema.parse({ rows: [{ brand_name: 'A' }] }).create).toEqual({
      generics: [],
      manufacturers: [],
    });
    expect(
      ProductImportRequestSchema.safeParse({ rows: Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => ({})) }).success,
    ).toBe(false);
  });
});
