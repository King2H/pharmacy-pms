import { describe, expect, it } from 'vitest';
import {
  CancelDispensingOrderRequestSchema,
  DispensingOrderQuerySchema,
  PayDispensingOrderRequestSchema,
  PrepareDispensingOrderRequestSchema,
  VerifyDispensingOrderRequestSchema,
} from './dispensingOrders.js';

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.error?.issues.map((issue) => [issue.path.join('.'), issue.message]);

describe('dispensing orders (#113)', () => {
  it('prepares lines, linked to the prescription named as a sale links them', () => {
    expect(PrepareDispensingOrderRequestSchema.parse({ lines: [{ unitId: id(1), quantity: 2 }] })).toEqual({
      lines: [{ unitId: id(1), quantity: 2, prescriptionItemId: null }],
      prescriptionId: null,
      note: '',
    });
    expect(
      PrepareDispensingOrderRequestSchema.parse({
        prescriptionId: id(9),
        lines: [{ unitId: id(1), quantity: 2, prescriptionItemId: id(10) }],
        note: '  waiting outside ',
      }),
    ).toMatchObject({ prescriptionId: id(9), note: 'waiting outside' });
    expect(
      issues(
        PrepareDispensingOrderRequestSchema.safeParse({
          lines: [{ unitId: id(1), quantity: 2, prescriptionItemId: id(10) }],
        }),
      ),
    ).toEqual([['lines.0.prescriptionItemId', 'Choose the prescription first']]);
    expect(
      issues(
        PrepareDispensingOrderRequestSchema.safeParse({
          prescriptionId: id(9),
          lines: [{ unitId: id(1), quantity: 1 }],
        }),
      ),
    ).toEqual([['prescriptionId', 'No line is dispensed from it']]);
    expect(PrepareDispensingOrderRequestSchema.safeParse({ lines: [] }).success).toBe(false);
  });

  it('verifies with an optional counselling note, and cancels with a reason', () => {
    expect(VerifyDispensingOrderRequestSchema.parse({})).toEqual({ counsellingNote: null });
    expect(VerifyDispensingOrderRequestSchema.parse({ counsellingNote: '  ' })).toEqual({ counsellingNote: null });
    expect(VerifyDispensingOrderRequestSchema.parse({ counsellingNote: ' With food ' })).toEqual({
      counsellingNote: 'With food',
    });
    expect(CancelDispensingOrderRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
  });

  it('pays with the payments of a sale', () => {
    const payment = { methodId: id(3), amount: '90' };
    expect(PayDispensingOrderRequestSchema.parse({ idempotencyKey: id(1), payments: [payment] })).toMatchObject({
      customerId: null,
    });
    expect(
      issues(PayDispensingOrderRequestSchema.safeParse({ idempotencyKey: id(1), payments: [payment, payment] })),
    ).toEqual([['payments', 'Each method once']]);
  });

  it('lists by status, a page at a time', () => {
    expect(DispensingOrderQuerySchema.parse({ status: 'verified' })).toEqual({
      status: 'verified',
      page: 1,
      pageSize: 20,
    });
    expect(DispensingOrderQuerySchema.safeParse({ status: 'ready' }).success).toBe(false);
    expect(DispensingOrderQuerySchema.parse({ payable: 'true' }).payable).toBe(true);
    expect(DispensingOrderQuerySchema.parse({ payable: 'false' }).payable).toBe(false);
  });
});
