import { describe, expect, it } from 'vitest';
import { AGEING_BUCKETS, ageingBucket } from './payables.js';
import {
  AllocateCustomerPaymentRequestSchema,
  CustomerPaymentQuerySchema,
  RecordCustomerPaymentRequestSchema,
  VoidCustomerPaymentRequestSchema,
} from './receivables.js';

const customerId = '00000000-0000-4000-8000-000000000001';
const methodId = '00000000-0000-4000-8000-000000000002';
const idempotencyKey = '00000000-0000-4000-8000-0000000000ee';
const sale = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const issues = (body: Record<string, unknown>) =>
  RecordCustomerPaymentRequestSchema.safeParse({ idempotencyKey, customerId, methodId, amount: '100', ...body })
    .error?.issues.map((issue) => issue.path.join('.'))
    .sort();

describe('Customer payment requests (#128)', () => {
  it('requires an idempotency key (#186)', () => {
    expect(issues({ idempotencyKey: undefined })).toEqual(['idempotencyKey']);
    expect(issues({ idempotencyKey: 'not-a-key' })).toEqual(['idempotencyKey']);
  });

  it('reads a payment with its defaults: today, oldest sales first, not into the drawer', () => {
    expect(
      RecordCustomerPaymentRequestSchema.parse({
        idempotencyKey,
        customerId,
        methodId,
        amount: ' 2500.50 ',
        reference: ' ',
        payer: ' Abebe ',
        notes: '',
      }),
    ).toEqual({
      idempotencyKey,
      customerId,
      paymentDate: null,
      methodId,
      amount: '2500.50',
      reference: null,
      payer: 'Abebe',
      notes: null,
      intoDrawer: false,
      allocations: null,
    });
  });

  it('takes only an amount above zero', () => {
    expect(issues({ amount: '0' })).toEqual(['amount']);
    expect(issues({ amount: '-5' })).toEqual(['amount']);
    expect(issues({ amount: '1.234' })).toEqual(['amount']);
  });

  it('allocates each sale once, never more than the payment', () => {
    expect(
      issues({
        allocations: [
          { saleId: sale(1), amount: '60' },
          { saleId: sale(2), amount: '40' },
        ],
      }),
    ).toBeUndefined();
    expect(issues({ allocations: [] })).toBeUndefined();
    expect(
      issues({
        allocations: [
          { saleId: sale(1), amount: '60' },
          { saleId: sale(2), amount: '40.01' },
        ],
      }),
    ).toEqual(['allocations']);
    expect(
      issues({
        allocations: [
          { saleId: sale(1), amount: '10' },
          { saleId: sale(1), amount: '10' },
        ],
      }),
    ).toEqual(['allocations']);
    expect(issues({ allocations: [{ saleId: sale(1), amount: '0' }] })).toEqual(['allocations.0.amount']);
    // A bad amount is reported once, on itself.
    expect(issues({ amount: 'x', allocations: [{ saleId: sale(1), amount: '10' }] })).toEqual(['amount']);
  });

  it('allocates later, oldest first by default', () => {
    expect(AllocateCustomerPaymentRequestSchema.parse({})).toEqual({ allocations: null });
  });

  it('voids with a reason', () => {
    expect(VoidCustomerPaymentRequestSchema.safeParse({ reason: ' ' }).success).toBe(false);
    expect(VoidCustomerPaymentRequestSchema.parse({ reason: ' Cheque bounced ' })).toEqual({
      reason: 'Cheque bounced',
    });
  });

  it('lists every status by default, in a period that starts before it ends', () => {
    expect(CustomerPaymentQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
    expect(CustomerPaymentQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
  });
});

describe('Ageing buckets (payables and receivables)', () => {
  it('ages by days past the due date', () => {
    const due = '2026-01-31';
    expect(
      [
        '2026-01-20',
        '2026-01-31',
        '2026-02-01',
        '2026-03-02',
        '2026-03-03',
        '2026-04-01',
        '2026-04-02',
        '2026-05-01',
        '2026-05-02',
      ].map((asOf) => ageingBucket(due, asOf)),
    ).toEqual([
      'current',
      'current',
      'days1To30',
      'days1To30',
      'days31To60',
      'days31To60',
      'days61To90',
      'days61To90',
      'over90',
    ]);
    expect(AGEING_BUCKETS).toHaveLength(5);
  });
});
