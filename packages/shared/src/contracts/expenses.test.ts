import { describe, expect, it } from 'vitest';
import {
  CreateExpenseCategoryRequestSchema,
  ExpenseQuerySchema,
  RecordExpenseRequestSchema,
  UpdateExpenseCategoryRequestSchema,
} from './expenses.js';

const categoryId = '00000000-0000-4000-8000-000000000001';
const idempotencyKey = '00000000-0000-4000-8000-0000000000ee';
const issues = (body: Record<string, unknown>) =>
  RecordExpenseRequestSchema.safeParse({
    idempotencyKey,
    categoryId,
    payee: 'EEU',
    amount: '100',
    method: 'cash',
    ...body,
  })
    .error?.issues.map((issue) => issue.path.join('.'))
    .sort();

describe('Expense requests', () => {
  it('requires an idempotency key (#186)', () => {
    expect(issues({ idempotencyKey: undefined })).toEqual(['idempotencyKey']);
    expect(issues({ idempotencyKey: 'not-a-key' })).toEqual(['idempotencyKey']);
  });

  it('reads an expense with its defaults', () => {
    expect(
      RecordExpenseRequestSchema.parse({
        idempotencyKey,
        categoryId,
        payee: ' Ethiopian Electric Utility ',
        description: ' ',
        amount: ' 1150 ',
        method: 'cash',
      }),
    ).toEqual({
      idempotencyKey,
      expenseDate: null,
      categoryId,
      payee: 'Ethiopian Electric Utility',
      description: null,
      amount: '1150',
      vatAmount: '0',
      method: 'cash',
      reference: null,
      fromDrawer: false,
    });
  });

  it('requires the reference for every method but cash, and refuses one for cash (#122)', () => {
    for (const method of ['bank_transfer', 'cheque', 'mobile_money']) {
      expect(issues({ method, reference: ' ' })).toEqual(['reference']);
      expect(issues({ method, reference: 'FT2601' })).toBeUndefined();
    }
    expect(issues({ method: 'cash', reference: 'R1' })).toEqual(['reference']);
  });

  it('takes only cash from the drawer', () => {
    expect(issues({ fromDrawer: true })).toBeUndefined();
    expect(issues({ method: 'cheque', reference: '000123', fromDrawer: true })).toEqual(['fromDrawer']);
  });

  it('keeps the VAT below the amount and the amounts valid', () => {
    expect(issues({ vatAmount: '15' })).toBeUndefined();
    expect(issues({ vatAmount: '100' })).toEqual(['vatAmount']);
    expect(issues({ vatAmount: '-1' })).toEqual(['vatAmount']);
    expect(issues({ amount: '0' })).toEqual(['amount']);
    expect(issues({ amount: 'ten' })).toEqual(['amount']);
  });
});

describe('Expense categories', () => {
  it('reads a new category in capitals', () => {
    expect(CreateExpenseCategoryRequestSchema.parse({ code: ' bank_fees ', nameEn: 'Bank fees' })).toEqual({
      code: 'BANK_FEES',
      nameEn: 'Bank fees',
      nameAm: null,
    });
    expect(CreateExpenseCategoryRequestSchema.safeParse({ code: 'bank fees', nameEn: 'x' }).success).toBe(false);
  });

  it('changes at least one field; an empty Amharic name is none', () => {
    expect(UpdateExpenseCategoryRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateExpenseCategoryRequestSchema.parse({ nameAm: ' ' })).toEqual({ nameAm: null });
  });
});

describe('Expense list query', () => {
  it('lists posted expenses by default', () => {
    expect(ExpenseQuerySchema.parse({})).toEqual({ status: 'posted', page: 1, pageSize: 50 });
  });
});
