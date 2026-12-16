import { describe, expect, it } from 'vitest';
import { CreateCustomerRequestSchema, CustomerQuerySchema, UpdateCustomerRequestSchema } from './customers.js';

describe('Customer requests', () => {
  it('reads a new customer with its defaults, tidying the code, TIN and phone', () => {
    expect(
      CreateCustomerRequestSchema.parse({
        code: ' clinic-a ',
        name: ' Bole Clinic ',
        tin: '0012 345 678',
        phone: '+251  911 234567',
        contactName: '',
      }),
    ).toEqual({
      code: 'CLINIC-A',
      name: 'Bole Clinic',
      tin: '0012345678',
      contactName: null,
      phone: '+251 911 234567',
      address: null,
      creditLimit: '0',
      paymentTermsDays: 30,
      notes: null,
    });
  });

  it('takes empty optional fields as none', () => {
    expect(CreateCustomerRequestSchema.parse({ name: 'X', tin: ' ', phone: '' })).toMatchObject({
      tin: null,
      phone: null,
    });
  });

  it('refuses a negative or malformed credit limit and a bad TIN', () => {
    expect(CreateCustomerRequestSchema.safeParse({ name: 'X', creditLimit: '-1' }).success).toBe(false);
    expect(CreateCustomerRequestSchema.safeParse({ name: 'X', creditLimit: '1.234' }).success).toBe(false);
    expect(CreateCustomerRequestSchema.safeParse({ name: 'X', tin: '123' }).success).toBe(false);
    expect(CreateCustomerRequestSchema.parse({ name: 'X', creditLimit: '25000.50' }).creditLimit).toBe('25000.50');
  });

  it('changes at least one field and never the code', () => {
    expect(UpdateCustomerRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateCustomerRequestSchema.parse({ isActive: false, code: 'NEW', notes: ' Pays monthly ' })).toEqual({
      isActive: false,
      notes: 'Pays monthly',
    });
  });

  it('finds active customers a page at a time by default', () => {
    expect(CustomerQuerySchema.parse({ search: ' bole ' })).toEqual({
      search: 'bole',
      status: 'active',
      page: 1,
      pageSize: 50,
    });
  });
});
