import { describe, expect, it } from 'vitest';
import {
  CompleteSaleRequestSchema,
  CustomerStatementQuerySchema,
  HeldSaleQuerySchema,
  HoldSaleRequestSchema,
  LateEntrySaleRequestSchema,
  SaleNumberParamsSchema,
  SaleReturnRequestSchema,
  VoidSaleRequestSchema,
} from './sales.js';

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const request = (overrides: Record<string, unknown> = {}) => ({
  idempotencyKey: id(1),
  lines: [{ unitId: id(2), quantity: 2 }],
  payments: [{ methodId: id(3), amount: '90' }],
  ...overrides,
});

describe('CompleteSaleRequestSchema', () => {
  it('reads a sale, with no reference or tendered amount when left out or blank', () => {
    const parsed = CompleteSaleRequestSchema.parse(
      request({ payments: [{ methodId: id(3), amount: ' 90 ', reference: '  ', tendered: null }] }),
    );
    expect(parsed.payments).toEqual([{ methodId: id(3), amount: '90', reference: null, payer: null, tendered: null }]);
  });

  it('takes a chosen lot, with an empty reason when none is given', () => {
    const parsed = CompleteSaleRequestSchema.parse(
      request({ lines: [{ unitId: id(2), quantity: 1, lot: { lotId: id(4), locationId: id(5) } }] }),
    );
    expect(parsed.lines[0]?.lot).toEqual({ lotId: id(4), locationId: id(5), reason: '' });
  });

  it('refuses amounts of nothing, whole-number problems and a method twice', () => {
    const issues = (body: unknown) =>
      CompleteSaleRequestSchema.safeParse(body).error?.issues.map((issue) => issue.path.join('.'));
    expect(issues(request({ payments: [{ methodId: id(3), amount: '0' }] }))).toEqual(['payments.0.amount']);
    expect(issues(request({ payments: [{ methodId: id(3), amount: '90', tendered: '-1' }] }))).toEqual([
      'payments.0.tendered',
    ]);
    expect(issues(request({ lines: [{ unitId: id(2), quantity: 1.5 }] }))).toEqual(['lines.0.quantity']);
    expect(issues(request({ lines: [] }))).toEqual(['lines']);
    expect(
      issues(
        request({
          payments: [
            { methodId: id(3), amount: '40' },
            { methodId: id(3), amount: '50' },
          ],
        }),
      ),
    ).toEqual(['payments']);
  });

  it('dispenses lines from the prescription it names, verified by a pharmacist (#112)', () => {
    const parsed = CompleteSaleRequestSchema.parse(
      request({
        prescriptionId: id(6),
        lines: [
          { unitId: id(2), quantity: 2, prescriptionItemId: id(7) },
          { unitId: id(8), quantity: 1, prescriptionItemId: null },
        ],
        verification: { username: 'pharmacist', password: 'secret' },
      }),
    );
    expect(parsed.prescriptionId).toBe(id(6));
    expect(parsed.lines.map((line) => line.prescriptionItemId)).toEqual([id(7), null]);
    expect(parsed.verification).toEqual({ username: 'pharmacist', password: 'secret' });
    expect(CompleteSaleRequestSchema.parse(request())).toMatchObject({ prescriptionId: null });

    const issues = (body: unknown) =>
      CompleteSaleRequestSchema.safeParse(body).error?.issues.map((issue) => [issue.path.join('.'), issue.message]);
    expect(issues(request({ lines: [{ unitId: id(2), quantity: 1, prescriptionItemId: id(7) }] }))).toEqual([
      ['lines.0.prescriptionItemId', 'Choose the prescription first'],
    ]);
    expect(issues(request({ prescriptionId: id(6) }))).toEqual([['prescriptionId', 'No line is dispensed from it']]);
    expect(
      issues(
        request({
          prescriptionId: id(6),
          lines: [{ unitId: id(2), quantity: 1, prescriptionItemId: id(7) }],
          verification: { username: 'pharmacist', pin: '1234', password: 'secret' },
        }),
      ),
    ).toEqual([['verification.pin', 'Give the PIN or the password, not both']]);
  });

  it('takes a percent or an amount off a line or the sale, and an approval that is not part of the fingerprint', () => {
    const parsed = CompleteSaleRequestSchema.parse(
      request({
        lines: [{ unitId: id(2), quantity: 2, discount: { percent: ' 12.5 ' } }],
        discount: { amount: '10' },
        approval: { username: 'senior', pin: '1234', reason: 'Loyal customer' },
      }),
    );
    expect(parsed.lines[0]?.discount).toEqual({ percent: '12.5' });
    expect(parsed.discount).toEqual({ amount: '10' });
    expect(parsed.approval?.username).toBe('senior');
  });

  it('refuses a discount of nothing, over 100%, or both a percent and an amount', () => {
    const line = (discount: unknown) => request({ lines: [{ unitId: id(2), quantity: 1, discount }] });
    for (const discount of [{ percent: '0' }, { percent: '100.01' }, { percent: '5%' }, { amount: '0' }]) {
      expect(CompleteSaleRequestSchema.safeParse(line(discount)).success).toBe(false);
    }
    expect(CompleteSaleRequestSchema.safeParse(request({ discount: { percent: '5', amount: '1' } })).success).toBe(
      false,
    );
    expect(CompleteSaleRequestSchema.safeParse(line({ percent: '100' })).success).toBe(true);
  });
});

describe('held sales', () => {
  it('holds lines with an empty note by default, and refuses an empty sale', () => {
    expect(HoldSaleRequestSchema.parse({ lines: [{ unitId: id(2), quantity: 1 }] })).toEqual({
      note: '',
      lines: [{ unitId: id(2), quantity: 1 }],
    });
    expect(HoldSaleRequestSchema.safeParse({ note: 'x', lines: [] }).success).toBe(false);
    expect(
      HoldSaleRequestSchema.safeParse({ note: 'x'.repeat(81), lines: [{ unitId: id(2), quantity: 1 }] }).success,
    ).toBe(false);
  });

  it('reads the stale filter as a boolean, and none when left out', () => {
    expect(HeldSaleQuerySchema.parse({ stale: 'true' })).toEqual({ stale: true, page: 1, pageSize: 20 });
    expect(HeldSaleQuerySchema.parse({ stale: 'false' }).stale).toBe(false);
    expect(HeldSaleQuerySchema.parse({}).stale).toBeUndefined();
    expect(HeldSaleQuerySchema.safeParse({ stale: 'yes' }).success).toBe(false);
  });
});

describe('voids and returns', () => {
  const saleReturn = (overrides: Record<string, unknown> = {}) => ({
    idempotencyKey: id(1),
    saleId: id(2),
    reason: ' Unopened ',
    refund: { methodId: id(3) },
    lines: [{ lineNo: 1, quantity: 2 }],
    ...overrides,
  });

  it('reads a return with no reference and no restock unless given, each line once', () => {
    expect(SaleReturnRequestSchema.parse(saleReturn())).toEqual({
      idempotencyKey: id(1),
      saleId: id(2),
      reason: 'Unopened',
      refund: { methodId: id(3), reference: null },
      lines: [{ lineNo: 1, quantity: 2, restock: false }],
    });
    expect(
      SaleReturnRequestSchema.parse(saleReturn({ refund: { methodId: id(3), reference: ' TX1 ' } })).refund,
    ).toEqual({ methodId: id(3), reference: 'TX1' });
    const twice = SaleReturnRequestSchema.safeParse(
      saleReturn({
        lines: [
          { lineNo: 1, quantity: 1 },
          { lineNo: 1, quantity: 1 },
        ],
      }),
    );
    expect(twice.error?.issues[0]?.message).toBe('Each line once');
  });

  it('needs a reason to void, and reads a sale number as printed', () => {
    expect(VoidSaleRequestSchema.safeParse({ reason: ' ab ' }).success).toBe(false);
    expect(VoidSaleRequestSchema.parse({ reason: 'Wrong product' })).toEqual({ reason: 'Wrong product' });
    expect(SaleNumberParamsSchema.parse({ number: ' b01-sal-2026-000001 ' })).toEqual({
      number: 'B01-SAL-2026-000001',
    });
  });
});

describe('credit sales', () => {
  it('reads no customer when left out, and the customer when given', () => {
    expect(CompleteSaleRequestSchema.parse(request()).customerId).toBeNull();
    expect(CompleteSaleRequestSchema.parse(request({ customerId: id(9) })).customerId).toBe(id(9));
  });

  it('takes a statement period that starts before it ends, either end left out', () => {
    expect(CustomerStatementQuerySchema.parse({})).toEqual({});
    expect(CustomerStatementQuerySchema.parse({ from: '2026-11-01', to: '2026-11-30' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(CustomerStatementQuerySchema.safeParse({ from: '2026-12-01', to: '2026-11-30' }).success).toBe(false);
  });
});

describe('LateEntrySaleRequestSchema', () => {
  const request = {
    idempotencyKey: id(1),
    lines: [{ unitId: id(2), quantity: 2 }],
    payments: [{ methodId: id(3), amount: '10' }],
    lateEntry: { occurredAt: '2026-12-23T08:15:00+03:00', paperSlip: ' P-001 ' },
  };

  it('takes a paper sale with its real time and slip, and dispenses no prescription', () => {
    const parsed = LateEntrySaleRequestSchema.parse(request);
    expect(parsed.prescriptionId).toBeNull();
    expect(parsed.lateEntry).toEqual({ occurredAt: '2026-12-23T08:15:00+03:00', paperSlip: 'P-001' });
    expect(parsed.lines[0]!.prescriptionItemId).toBeNull();
  });

  it('refuses a prescription, a line from one, a blank slip and a time without an offset', () => {
    expect(LateEntrySaleRequestSchema.safeParse({ ...request, prescriptionId: id(4) }).success).toBe(false);
    expect(LateEntrySaleRequestSchema.safeParse({ ...request, verification: {} }).success).toBe(false);
    const linked = LateEntrySaleRequestSchema.safeParse({
      ...request,
      lines: [{ unitId: id(2), quantity: 2, prescriptionItemId: id(5) }],
    });
    expect(linked.error?.issues.map((issue) => issue.path)).toEqual([['lines', 0, 'prescriptionItemId']]);
    expect(
      LateEntrySaleRequestSchema.safeParse({ ...request, lateEntry: { ...request.lateEntry, paperSlip: '  ' } })
        .success,
    ).toBe(false);
    expect(
      LateEntrySaleRequestSchema.safeParse({
        ...request,
        lateEntry: { ...request.lateEntry, occurredAt: '2026-12-23T08:15:00' },
      }).success,
    ).toBe(false);
    expect(LateEntrySaleRequestSchema.safeParse({ ...request, lateEntry: undefined }).success).toBe(false);
  });
});
