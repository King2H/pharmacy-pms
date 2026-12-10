import { describe, expect, it } from 'vitest';
import { planSupplierImport, type SupplierLookups } from './supplierImport.policy.js';

const none: SupplierLookups = { codes: new Set(), names: new Set(), tins: new Set() };
const codes = (plan: ReturnType<typeof planSupplierImport>) =>
  plan.report.issues.map((issue) => [issue.row, issue.column, issue.code, issue.value]);

describe('planSupplierImport', () => {
  it('reads a row with the rules of the supplier form', () => {
    const plan = planSupplierImport(
      [
        {
          row: 2,
          code: ' epi ',
          name: ' Ethio  Pharma ',
          tin: '0012 345 678',
          licence_no: 'EFDA/1',
          contact_name: 'Almaz',
          phone: '+251  911 234567',
          email: 'A@B.ET',
          address: 'Bole',
          payment_terms_days: '60',
          notes: 'Delivers Tuesdays',
        },
      ],
      none,
    );
    expect(plan.report.rowsWithErrors).toBe(0);
    expect(plan.suppliers).toEqual([
      {
        code: 'EPI',
        name: 'Ethio  Pharma',
        tin: '0012345678',
        licenceNo: 'EFDA/1',
        contactName: 'Almaz',
        phone: '+251 911 234567',
        email: 'a@b.et',
        address: 'Bole',
        paymentTermsDays: 60,
        notes: 'Delivers Tuesdays',
      },
    ]);
  });

  it('names each invalid cell and a missing name; errors stop the whole import', () => {
    const plan = planSupplierImport(
      [
        { row: 2, tin: '123', payment_terms_days: '400' },
        { row: 3, name: 'B', tin: '0012345678', email: 'nope', phone: 'x', payment_terms_days: '7.5', code: '-' },
        { row: 4, name: 'Fine', tin: '0012345679' },
      ],
      none,
    );
    expect(codes(plan)).toEqual([
      [2, 'name', 'required', null],
      [2, 'tin', 'invalid', '123'],
      [2, 'payment_terms_days', 'invalid', '400'],
      [3, 'code', 'invalid', '-'],
      [3, 'phone', 'invalid', 'x'],
      [3, 'email', 'invalid', 'nope'],
      [3, 'payment_terms_days', 'invalid', '7.5'],
    ]);
    expect(plan.report.rowsWithErrors).toBe(2);
    expect(plan.suppliers).toEqual([]);
  });

  it('refuses codes, names and TINs that exist or repeat in the file, naming the earlier row', () => {
    const plan = planSupplierImport(
      [
        { row: 2, code: 'A1', name: 'Ethio', tin: '0000000001' },
        { row: 3, code: 'a1', name: 'ETHIO', tin: '0000000001' },
        { row: 4, code: 'OLD', name: 'Known supplier', tin: '0000000009' },
      ],
      { codes: new Set(['OLD']), names: new Set(['known supplier']), tins: new Set(['0000000009']) },
    );
    expect(codes(plan)).toEqual([
      [3, 'code', 'duplicate_code', '2'],
      [3, 'name', 'duplicate_name', '2'],
      [3, 'tin', 'duplicate_tin', '2'],
      [4, 'code', 'code_taken', 'OLD'],
      [4, 'name', 'name_taken', 'Known supplier'],
      [4, 'tin', 'tin_taken', '0000000009'],
    ]);
  });

  it('warns about a supplier without a TIN and numbers rows by position when the file does not', () => {
    const plan = planSupplierImport([{ name: 'No TIN' }], none);
    expect(plan.report).toMatchObject({ rowsWithErrors: 0, rowsWithWarnings: 1 });
    expect(codes(plan)).toEqual([[2, 'tin', 'no_tin', null]]);
    expect(plan.suppliers[0]).toMatchObject({ code: null, paymentTermsDays: 0 });
  });
});
