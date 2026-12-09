import { describe, expect, it } from 'vitest';
import {
  CreateGenericRequestSchema,
  CreateProductRequestSchema,
  ProductQuerySchema,
  productRuleIssues,
  UpdateGenericRequestSchema,
  UpdateProductRequestSchema,
} from './products.js';

const id = '01930000-0000-7000-8000-000000000001';
const paths = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => i.path.join('.'));

describe('generic contracts', () => {
  it('upper-case the ATC code and take empty optional text as none', () => {
    expect(CreateGenericRequestSchema.parse({ innName: ' Paracetamol ', atcCode: 'n02be01', notes: ' ' })).toEqual({
      innName: 'Paracetamol',
      atcCode: 'N02BE01',
      notes: null,
    });
    expect(CreateGenericRequestSchema.parse({ innName: 'X', atcCode: '' })).toMatchObject({ atcCode: null });
    expect(CreateGenericRequestSchema.safeParse({ innName: 'X', atcCode: 'N2' }).success).toBe(false);
    expect(UpdateGenericRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateGenericRequestSchema.parse({ atcCode: null, notes: ' For pain ' })).toEqual({
      atcCode: null,
      notes: 'For pain',
    });
  });
});

describe('product contracts', () => {
  const base = { brandName: 'Amoxil', categoryId: id, productClass: 'rx' };

  it('default the optional fields and upper-case a given internal code', () => {
    expect(CreateProductRequestSchema.parse({ ...base, internalCode: 'amx-500' })).toMatchObject({
      internalCode: 'AMX-500',
      genericId: null,
      strengthValue: null,
      taxCategory: 'standard',
      efdaRegNo: null,
    });
    expect(paths(CreateProductRequestSchema.safeParse({ ...base, internalCode: 'A' }))).toEqual(['internalCode']);
  });

  it('take a strength as a decimal text above zero', () => {
    expect(CreateProductRequestSchema.parse({ ...base, strengthValue: '0.25', strengthUnit: 'mg' })).toMatchObject({
      strengthValue: '0.25',
    });
    expect(paths(CreateProductRequestSchema.safeParse({ ...base, strengthValue: '0', strengthUnit: 'mg' }))).toEqual([
      'strengthValue',
    ]);
    expect(
      paths(CreateProductRequestSchema.safeParse({ ...base, strengthValue: '1.23456', strengthUnit: 'mg' })),
    ).toEqual(['strengthValue']);
  });

  it('check the rules between fields', () => {
    const product = {
      strengthValue: null,
      strengthUnit: null,
      strengthText: null,
      productClass: 'otc',
      controlledSchedule: null,
    };
    expect(productRuleIssues(product)).toEqual([]);
    expect(productRuleIssues({ ...product, strengthUnit: 'mg' }).map((i) => i.path)).toEqual([['strengthValue']]);
    expect(productRuleIssues({ ...product, strengthValue: '5' }).map((i) => i.path)).toEqual([['strengthUnit']]);
    expect(
      productRuleIssues({ ...product, strengthValue: '5', strengthUnit: 'mg', strengthText: '5 mg' }).map(
        (i) => i.path,
      ),
    ).toEqual([['strengthText']]);
    expect(productRuleIssues({ ...product, productClass: 'controlled' })[0]?.message).toBe(
      'A controlled medicine needs its schedule',
    );
    expect(productRuleIssues({ ...product, controlledSchedule: 'narcotic' })[0]?.message).toBe(
      'Only a controlled medicine has a schedule',
    );
    expect(paths(CreateProductRequestSchema.safeParse({ ...base, productClass: 'controlled' }))).toEqual([
      'controlledSchedule',
    ]);
  });

  it('never take an internal code on update, and need a change', () => {
    expect(UpdateProductRequestSchema.parse({ internalCode: 'X1', isActive: false })).toEqual({ isActive: false });
    expect(UpdateProductRequestSchema.safeParse({}).success).toBe(false);
  });

  it('default the list query to the first page of active products', () => {
    expect(ProductQuerySchema.parse({})).toEqual({ status: 'active', page: 1, pageSize: 50 });
    expect(ProductQuerySchema.parse({ page: '2', pageSize: '10' })).toMatchObject({ page: 2, pageSize: 10 });
    expect(ProductQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
  });
});
