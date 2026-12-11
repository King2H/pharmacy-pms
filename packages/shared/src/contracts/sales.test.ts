import { describe, expect, it } from 'vitest';
import { CompleteSaleRequestSchema } from './sales.js';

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
    expect(parsed.payments).toEqual([{ methodId: id(3), amount: '90', reference: null, tendered: null }]);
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
});
