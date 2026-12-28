import { describe, expect, it } from 'vitest';
import {
  CreateSupplierCreditNoteRequestSchema,
  CreateSupplierPaymentRequestSchema,
  SupplierInvoiceQuerySchema,
} from './payables.js';

const supplierId = '00000000-0000-4000-8000-000000000001';
const invoiceId = '00000000-0000-4000-8000-00000000000a';
const idempotencyKey = '00000000-0000-4000-8000-0000000000ee';

describe('Supplier payment requests', () => {
  it('requires an idempotency key on a payment and a credit note (#186)', () => {
    const payment = { supplierId, method: 'cash', allocations: [{ invoiceId, amount: '1' }] };
    const note = { invoiceId, amount: '1', reason: 'x' };
    for (const result of [
      CreateSupplierPaymentRequestSchema.safeParse(payment),
      CreateSupplierCreditNoteRequestSchema.safeParse(note),
      CreateSupplierPaymentRequestSchema.safeParse({ ...payment, idempotencyKey: 'x' }),
      CreateSupplierCreditNoteRequestSchema.safeParse({ ...note, idempotencyKey: 'x' }),
    ]) {
      expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['idempotencyKey']);
    }
  });

  it('reads a payment with its defaults', () => {
    expect(
      CreateSupplierPaymentRequestSchema.parse({
        idempotencyKey,
        supplierId,
        method: 'cash',
        reference: ' ',
        allocations: [{ invoiceId, amount: ' 100.5 ' }],
      }),
    ).toEqual({
      idempotencyKey,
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
        idempotencyKey,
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
      CreateSupplierPaymentRequestSchema.safeParse({ idempotencyKey, supplierId, method: 'cash', allocations }).error
        ?.issues;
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
    expect(
      CreateSupplierCreditNoteRequestSchema.parse({ idempotencyKey, invoiceId, amount: '50', reason: ' Damaged ' }),
    ).toEqual({
      idempotencyKey,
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
      CreateSupplierCreditNoteRequestSchema.safeParse({ idempotencyKey, invoiceId, reason: 'x', ...body }).error
        ?.issues[0];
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
