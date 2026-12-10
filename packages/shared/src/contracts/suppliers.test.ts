import { describe, expect, it } from 'vitest';
import {
  CreateSupplierRequestSchema,
  SupplierImportRequestSchema,
  SupplierQuerySchema,
  supplierRowsFromTable,
  UpdateSupplierRequestSchema,
} from './suppliers.js';

describe('Supplier requests', () => {
  it('needs only a name; empty fields are none and payment terms default to cash', () => {
    expect(CreateSupplierRequestSchema.parse({ name: ' Ethio Pharma ', tin: '', email: '', licenceNo: ' ' })).toEqual({
      name: 'Ethio Pharma',
      tin: null,
      licenceNo: null,
      contactName: null,
      phone: null,
      email: null,
      address: null,
      paymentTermsDays: 0,
      notes: null,
    });
  });

  it('tidies codes, TINs, phones and e-mail addresses as typed', () => {
    const supplier = CreateSupplierRequestSchema.parse({
      code: ' s-01 ',
      name: 'A',
      tin: '0012 345 678',
      phone: ' +251  911 234567 ',
      email: 'Sales@Example.ET',
      licenceNo: ' EFDA/WS/123 ',
      paymentTermsDays: 30,
    });
    expect(supplier).toMatchObject({
      code: 'S-01',
      tin: '0012345678',
      phone: '+251 911 234567',
      email: 'sales@example.et',
      licenceNo: 'EFDA/WS/123',
      paymentTermsDays: 30,
    });
  });

  it('refuses a TIN that is not ten digits, a bad phone or e-mail, and terms beyond a year', () => {
    for (const bad of [
      { tin: '12345' },
      { tin: '12345678901' },
      { phone: 'call me' },
      { email: 'not-an-address' },
      { paymentTermsDays: 366 },
      { paymentTermsDays: -1 },
      { paymentTermsDays: 1.5 },
      { code: 'a' },
    ]) {
      expect(CreateSupplierRequestSchema.safeParse({ name: 'A', ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('changes at least one field and never the code', () => {
    expect(UpdateSupplierRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateSupplierRequestSchema.parse({ code: 'X1', isActive: false })).toEqual({ isActive: false });
  });

  it('lists active suppliers by default, a page at a time', () => {
    expect(SupplierQuerySchema.parse({})).toEqual({ status: 'active', page: 1, pageSize: 50 });
    expect(SupplierQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
  });
});

describe('Supplier import rows', () => {
  it('reads the supplier columns and names the missing required one', () => {
    const table = supplierRowsFromTable([
      ['Name', 'TIN', 'Payment terms days', 'Fax'],
      ['Ethio Pharma', '0012345678', '30', '011'],
    ]);
    expect(table.rows).toEqual([{ row: 2, name: 'Ethio Pharma', tin: '0012345678', payment_terms_days: '30' }]);
    expect(table.unknownColumns).toEqual(['Fax']);
    expect(supplierRowsFromTable([['tin']]).missingColumns).toEqual(['name']);
  });

  it('takes rows of text cells', () => {
    expect(SupplierImportRequestSchema.safeParse({ rows: [{ name: 'A' }] }).success).toBe(true);
    expect(SupplierImportRequestSchema.safeParse({ rows: [] }).success).toBe(false);
  });
});
