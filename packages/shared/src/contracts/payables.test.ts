import { describe, expect, it } from 'vitest';
import {
  CreateSupplierCreditNoteRequestSchema,
  CreateSupplierPaymentRequestSchema,
  SupplierInvoiceQuerySchema,
} from './payables.js';

const supplierId = '00000000-0000-4000-8000-000000000001';
const invoiceId = '00000000-0000-4000-8000-00000000000a';

describe('Supplier payment requests', () => {
  it('reads a payment with its defaults', () => {
    expect(
      CreateSupplierPaymentRequestSchema.parse({
        supplierId,
        method: 'cash',
        reference: ' ',
        allocations: [{ invoiceId, amount: ' 100.5 ' }],
      }),
    ).toEqual({
      supplierId,
      paymentDate: null,
      method: 'cash',
      reference: null,
      notes: null,
      withhold: false,
      allocations: [{ invoiceId, amount: '100.5' }],
    });
  });

  it('requires the reference for every method but cash (#122)', () => {
    const issues = (method: string, reference?: string) =>
      CreateSupplierPaymentRequestSchema.safeParse({
        supplierId,
        method,
        reference,
        allocations: [{ invoiceId, amount: '1' }],
      }).error?.issues.map((issue) => issue.path.join('.'));
    for (const method of ['bank_transfer', 'cheque', 'mobile_money'])
      expect(issues(method, ' ')).toEqual(['reference']);
    expect(issues('cheque', '000123')).toBeUndefined();
    expect(issues('cash')).toBeUndefined();
  });

  it('refuses an invoice twice, nothing to settle and amounts that are not birr above zero', () => {
    const issues = (allocations: unknown[]) =>
      CreateSupplierPaymentRequestSchema.safeParse({ supplierId, method: 'cash', allocations }).error?.issues;
    expect(issues([])?.[0]?.path).toEqual(['allocations']);
    expect(
      issues([
        { invoiceId, amount: '1' },
        { invoiceId, amount: '2' },
      ])?.[0],
    ).toMatchObject({ path: ['allocations', 1, 'invoiceId'], message: 'The invoice is on another line' });
    expect(issues([{ invoiceId, amount: '0' }])?.[0]?.message).toBe('More than zero');
    expect(issues([{ invoiceId, amount: '1.234' }])?.[0]?.message).toMatch('2 decimal places');
  });
});

describe('Supplier credit note requests', () => {
  it('reads a credit note, VAT none unless given', () => {
    expect(CreateSupplierCreditNoteRequestSchema.parse({ invoiceId, amount: '50', reason: ' Damaged ' })).toEqual({
      invoiceId,
      supplierReference: null,
      noteDate: null,
      amount: '50',
      taxAmount: '0',
      reason: 'Damaged',
    });
  });

  it('refuses VAT above the amount or below zero', () => {
    const issue = (body: Record<string, unknown>) =>
      CreateSupplierCreditNoteRequestSchema.safeParse({ invoiceId, reason: 'x', ...body }).error?.issues[0];
    expect(issue({ amount: '10', taxAmount: '10.01' })).toMatchObject({ path: ['taxAmount'] });
    expect(issue({ amount: '10', taxAmount: '-1' })?.message).toBe('Not below zero');
    expect(issue({ amount: 'ten', taxAmount: '1' })?.path).toEqual(['amount']);
  });
});

describe('Supplier invoice queries', () => {
  it('lists unpaid invoices by default', () => {
    expect(SupplierInvoiceQuerySchema.parse({})).toEqual({ status: 'unpaid', page: 1, pageSize: 50 });
  });
});
