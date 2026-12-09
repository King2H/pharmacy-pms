import { MAX_REPORTED_ISSUES, searchKey, type ProductImportRow } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import { entriesByName, entryCode, planImport, similarityKey, type ImportLookups } from './productImport.policy.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entries = (...list: [number, string, string, string, boolean?][]) =>
  entriesByName(
    list.map(([n, code, nameEn, nameAm, isActive = true]) => ({ id: id(n), code, isActive, names: [nameEn, nameAm] })),
  );

function lookups(overrides: Partial<ImportLookups> = {}): ImportLookups {
  return {
    generics: new Map([
      [searchKey('Amoxicillin'), { id: id(1), isActive: true, atcCode: 'J01CA04' }],
      [searchKey('Old generic'), { id: id(2), isActive: false, atcCode: null }],
    ]),
    references: {
      dosageFormId: entries([10, 'capsule', 'Capsule', 'ካፕሱል'], [11, 'tablet', 'Tablet', 'ኪኒን']),
      routeId: entries([12, 'oral', 'Oral', 'በአፍ']),
      categoryId: entries([13, 'medicine', 'Medicine', 'መድኃኒት'], [14, 'old', 'Old category', 'አሮጌ', false]),
      therapeuticClassId: entries(),
      manufacturerId: entries([15, 'cadila', 'Cadila Pharmaceuticals', 'ካዲላ']),
      countryId: entries([16, 'IN', 'India', 'ሕንድ']),
      storageConditionId: entries(),
    },
    existingCodes: new Set(['P000001']),
    existingProducts: new Map(),
    creatable: { generics: 'any', manufacturers: 'any' },
    ...overrides,
  };
}

const amoxil: ProductImportRow = {
  row: 2,
  brand_name: 'Amoxil',
  generic: 'amoxicillin',
  strength: '500 mg',
  dosage_form: 'Capsule',
  category: 'መድኃኒት',
  manufacturer: 'CADILA',
  country: 'in',
  product_class: 'Prescription only',
};

const issues = (rows: ProductImportRow[], options?: Partial<ImportLookups>) =>
  planImport(rows, lookups(options)).report.issues.map(({ row, column, code, value }) => ({
    row,
    column,
    code,
    value,
  }));

describe('product import rules', () => {
  it('reads a row into a product: names in either language and any case, strength with its unit', () => {
    const plan = planImport([amoxil], lookups());
    expect(plan.report).toEqual({
      rows: 1,
      rowsWithErrors: 0,
      rowsWithWarnings: 0,
      issues: [],
      moreIssues: 0,
      toCreate: { generics: [], manufacturers: [] },
    });
    expect(plan.products).toEqual([
      {
        row: 2,
        internalCode: null,
        brandName: 'Amoxil',
        generic: { id: id(1) },
        strengthValue: '500',
        strengthUnit: 'mg',
        strengthText: null,
        dosageFormId: id(10),
        routeId: null,
        categoryId: id(13),
        therapeuticClassId: null,
        manufacturer: { id: id(15) },
        countryId: id(16),
        storageConditionId: null,
        productClass: 'rx',
        controlledSchedule: null,
        taxCategory: 'standard',
        efdaRegNo: null,
      },
    ]);
  });

  it('accepts decimal commas, units in their own column in any case, and class, schedule and tax spellings', () => {
    const [product] = planImport(
      [
        {
          brand_name: 'Ketamine',
          strength: '0,50',
          strength_unit: 'MG/ML',
          category: 'medicine',
          product_class: 'CONTROLLED',
          controlled_schedule: 'Narcotic',
          tax_category: 'zero-rated',
          internal_code: 'k-1',
        },
      ],
      lookups(),
    ).products;
    expect(product).toMatchObject({
      row: 2,
      internalCode: 'K-1',
      strengthValue: '0.5',
      strengthUnit: 'mg/mL',
      productClass: 'controlled',
      controlledSchedule: 'narcotic',
      taxCategory: 'zero_rated',
    });
  });

  it('reports every error of a row by column, and plans no product while any row has one', () => {
    const plan = planImport(
      [
        amoxil,
        {
          row: 3,
          internal_code: 'p000001',
          generic: 'Old generic',
          atc_code: 'not atc',
          strength: 'five',
          strength_unit: 'spoons',
          dosage_form: 'Syrup',
          category: 'Old category',
          product_class: 'maybe',
          controlled_schedule: 'weekly',
          tax_category: 'vat',
          efda_reg_no: 'x'.repeat(61),
        },
      ],
      lookups(),
    );
    expect(plan.products).toEqual([]);
    expect(plan.report.rowsWithErrors).toBe(1);
    expect(plan.report.issues.map(({ column, code, value }) => [column, code, value])).toEqual([
      ['internal_code', 'code_taken', 'P000001'],
      ['brand_name', 'required', null],
      ['atc_code', 'invalid', 'NOT ATC'],
      ['generic', 'inactive', 'Old generic'],
      ['strength', 'invalid', 'five'],
      ['strength_unit', 'invalid', 'spoons'],
      ['dosage_form', 'not_found', 'Syrup'],
      ['category', 'inactive', 'Old category'],
      ['product_class', 'invalid', 'maybe'],
      ['controlled_schedule', 'invalid', 'weekly'],
      ['tax_category', 'invalid', 'vat'],
      ['efda_reg_no', 'invalid', 'x'.repeat(61)],
    ]);
  });

  it('checks the rules between fields once the cells are valid', () => {
    expect(
      issues([
        { brand_name: 'A', strength: '5', category: 'medicine', product_class: 'otc' },
        { brand_name: 'B', strength: '5 mg', strength_text: '5 mg + 2 mg', category: 'medicine', product_class: 'otc' },
        { brand_name: 'C', category: 'medicine', product_class: 'controlled' },
        { brand_name: 'D', category: 'medicine', product_class: 'rx', controlled_schedule: 'narcotic' },
        { brand_name: 'E', strength: '5 mg', strength_unit: 'g', category: 'medicine', product_class: 'otc' },
        { brand_name: 'F', strength: '5 MG', strength_unit: 'mg', product_class: 'otc' },
        { brand_name: 'G', strength: '0', strength_unit: 'mg', category: 'medicine', product_class: 'otc' },
      ]),
    ).toEqual([
      { row: 2, column: 'strength_unit', code: 'strength_needs_unit', value: null },
      { row: 3, column: 'strength_text', code: 'single_or_combination', value: null },
      { row: 4, column: 'controlled_schedule', code: 'schedule_required', value: null },
      { row: 5, column: 'controlled_schedule', code: 'schedule_not_allowed', value: null },
      { row: 6, column: 'strength', code: 'invalid', value: '5 mg' },
      { row: 7, column: 'category', code: 'required', value: null },
      { row: 8, column: 'strength', code: 'invalid', value: '0' },
    ]);
  });

  it('plans new generics and manufacturers in a dry run, once each, with the first ATC code given', () => {
    const plan = planImport(
      [
        { ...amoxil, generic: 'Cefalexin', manufacturer: 'Addis Pharmaceutical Factory' },
        { ...amoxil, row: 3, generic: 'CEFALEXIN', atc_code: 'j01db01', manufacturer: 'addis pharmaceutical factory' },
      ],
      lookups(),
    );
    expect(plan.report.toCreate).toEqual({ generics: ['Cefalexin'], manufacturers: ['Addis Pharmaceutical Factory'] });
    expect(plan.newGenerics).toEqual([{ key: searchKey('Cefalexin'), name: 'Cefalexin', atcCode: 'J01DB01' }]);
    expect(plan.products.map((p) => [p.generic, p.manufacturer])).toEqual([
      [{ create: searchKey('Cefalexin') }, { create: searchKey('Addis Pharmaceutical Factory') }],
      [{ create: searchKey('Cefalexin') }, { create: searchKey('Addis Pharmaceutical Factory') }],
    ]);
    expect(plan.report.issues.map((issue) => [issue.row, issue.column, issue.code, issue.severity])).toEqual([
      [2, 'generic', 'will_create', 'warning'],
      [2, 'manufacturer', 'will_create', 'warning'],
      [3, 'brand_name', 'duplicate_row', 'warning'],
    ]);
  });

  it('creates in an import only what was confirmed', () => {
    expect(
      issues([{ ...amoxil, generic: 'Cefalexin', manufacturer: 'New maker' }], {
        creatable: { generics: new Set([searchKey('cefalexin')]), manufacturers: new Set() },
      }),
    ).toEqual([
      { row: 2, column: 'manufacturer', code: 'not_found', value: 'New maker' },
      { row: 2, column: 'generic', code: 'will_create', value: 'Cefalexin' },
    ]);
    expect(
      issues([{ ...amoxil, manufacturer: 'Gone' }], {
        references: { ...lookups().references, manufacturerId: entries([20, 'gone', 'Gone', 'ጠፍቷል', false]) },
      }),
    ).toEqual([{ row: 2, column: 'manufacturer', code: 'inactive', value: 'Gone' }]);
  });

  it('warns of codes, products and rows that look alike, and of an ATC code that differs', () => {
    const existing = similarityKey({
      brandName: 'AMOXIL',
      strengthValue: '500.00',
      strengthUnit: 'mg',
      strengthText: null,
      dosageFormId: id(10),
    });
    expect(
      issues(
        [
          { ...amoxil, internal_code: 'A-1', atc_code: 'J01CA99' },
          { ...amoxil, row: 3, internal_code: 'a-1', atc_code: 'J01CA99' },
        ],
        { existingProducts: new Map([[existing, 'P000001']]) },
      ),
    ).toEqual([
      { row: 3, column: 'internal_code', code: 'duplicate_code', value: '2' },
      { row: 2, column: 'atc_code', code: 'atc_differs', value: 'J01CA04' },
      { row: 2, column: 'brand_name', code: 'similar_product', value: 'P000001' },
    ]);
  });

  it(`lists at most ${MAX_REPORTED_ISSUES} issues, errors first, and counts the rest`, () => {
    const rows = Array.from({ length: MAX_REPORTED_ISSUES + 5 }, () => ({ brand_name: 'X', category: 'medicine' }));
    const { report } = planImport([{ ...amoxil, generic: 'New' }, ...rows], lookups());
    expect(report.issues).toHaveLength(MAX_REPORTED_ISSUES);
    expect(report.issues.every((issue) => issue.code === 'required')).toBe(true);
    expect(report.moreIssues).toBe(6);
    expect(report.issues[0]?.message).toBe('Required');
  });

  it('makes reference codes from names: unique, and valid for an Amharic or one-letter name', () => {
    const taken = new Set(['cadila']);
    expect(entryCode('Cadila', taken)).toBe('cadila_2');
    expect(entryCode('Nestlé S.A.', taken)).toBe('nestle_s_a');
    expect(entryCode('ኢትዮ ፋርማ', taken)).toBe('mfr');
    expect(entryCode('ኢትዮ ፋርማ 2', taken)).toBe('mfr_2');
    expect(entryCode('X', taken)).toBe('mfr_x');
    expect(entryCode('3M Ethiopia', taken)).toBe('m_ethiopia');
  });
});
