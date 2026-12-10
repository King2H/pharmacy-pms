import { describe, expect, it } from 'vitest';
import {
  assertCanReceipt,
  checkReceipt,
  hasErrors,
  hasWarnings,
  percentChange,
  plannedLots,
  receiptLineTotal,
  receiptTotal,
  type CheckContext,
  type LineToCheck,
  type ReceiptToCheck,
} from './goodsReceipt.policy.js';
import { statusAfterReceiving } from './purchaseOrder.policy.js';

describe('goods receipt status', () => {
  it('lets only a draft change, post or be cancelled', () => {
    expect(() => assertCanReceipt('post', 'draft')).not.toThrow();
    expect(() => assertCanReceipt('edit', 'posted')).toThrow('A posted goods receipt cannot be changed');
    expect(() => assertCanReceipt('cancel', 'cancelled')).toThrow(
      expect.objectContaining({ code: 'GOODS_RECEIPT_STATUS', details: { status: 'cancelled', action: 'cancel' } }),
    );
  });
});

describe('receipt amounts and lots (G11)', () => {
  it('totals paid units only, to 2 places', () => {
    expect(receiptLineTotal(3, '10.3333').toFixed(2)).toBe('31.00');
    expect(
      receiptTotal([
        { paidQty: 3, unitCost: '10.3333' },
        { paidQty: 0, unitCost: '5' },
      ]).toFixed(2),
    ).toBe('31.00');
  });

  it('spreads the paid amount over every unit when bonus dilutes', () => {
    expect(plannedLots({ paidQty: 10, bonusQty: 2, unitCost: '450', factor: 100, bonusDilutes: true })).toEqual([
      { baseQuantity: 1200, baseUnitCost: '3.7500', bonus: false },
    ]);
    expect(plannedLots({ paidQty: 0, bonusQty: 1, unitCost: '450', factor: 10, bonusDilutes: true })).toEqual([
      { baseQuantity: 10, baseUnitCost: '0.0000', bonus: false },
    ]);
  });

  it('keeps the bonus apart at no cost when it does not dilute', () => {
    expect(plannedLots({ paidQty: 10, bonusQty: 2, unitCost: '450', factor: 100, bonusDilutes: false })).toEqual([
      { baseQuantity: 1000, baseUnitCost: '4.5000', bonus: false },
      { baseQuantity: 200, baseUnitCost: '0.0000', bonus: true },
    ]);
    expect(plannedLots({ paidQty: 0, bonusQty: 1, unitCost: '9', factor: 1, bonusDilutes: false })).toEqual([
      { baseQuantity: 1, baseUnitCost: '0.0000', bonus: true },
    ]);
    expect(plannedLots({ paidQty: 4, bonusQty: 0, unitCost: '9', factor: 3, bonusDilutes: false })).toEqual([
      { baseQuantity: 12, baseUnitCost: '3.0000', bonus: false },
    ]);
  });

  it('measures a cost change in percent', () => {
    expect(percentChange('4', '5')).toBe(25);
    expect(percentChange('3', '2')).toBe(-33.3);
  });
});

describe('what posting checks', () => {
  const today = '2026-12-10';
  const line = (overrides: Partial<LineToCheck> = {}): LineToCheck => ({
    lineNo: 1,
    productId: 'p1',
    factor: 10,
    purchasable: true,
    locationActive: true,
    expiryDate: '2028-12-31',
    mfgDate: '2026-01-01',
    paidQty: 10,
    bonusQty: 0,
    unitCost: '40',
    purchaseOrderLineId: null,
    ...overrides,
  });
  const receipt = (overrides: Partial<ReceiptToCheck> = {}): ReceiptToCheck => ({
    supplierActive: true,
    supplierInvoiceNo: 'INV-1',
    invoiceDate: today,
    invoiceAlreadyReceived: false,
    orderStatus: null,
    lines: [line()],
    ...overrides,
  });
  const context = (overrides: Partial<CheckContext> = {}): CheckContext => ({
    today,
    nearExpiryDays: 180,
    costChangeWarnPercent: 20,
    bonusDilutes: true,
    lastCosts: new Map(),
    prices: new Map(),
    orderLinesRemaining: new Map(),
    ...overrides,
  });
  const codes = (r: ReceiptToCheck, c: CheckContext = context()) => checkReceipt(r, c).map((i) => i.code);

  it('passes a complete receipt', () => {
    expect(checkReceipt(receipt(), context())).toEqual([]);
  });

  it("checks the receipt's own fields", () => {
    expect(
      codes(
        receipt({
          supplierActive: false,
          supplierInvoiceNo: null,
          invoiceDate: null,
          orderStatus: 'closed',
          lines: [],
        }),
      ),
    ).toEqual(['supplier_inactive', 'order_not_open', 'invoice_required', 'invoice_date_required', 'no_lines']);
    expect(codes(receipt({ invoiceAlreadyReceived: true, invoiceDate: '2026-12-11' }))).toEqual([
      'invoice_already_received',
      'invoice_date_future',
    ]);
  });

  it('blocks expired stock, impossible dates, units and locations no longer usable', () => {
    const issues = checkReceipt(
      receipt({
        lines: [
          line({ expiryDate: '2026-12-09', purchasable: false, locationActive: false }),
          line({ lineNo: 2, mfgDate: '2026-12-11' }),
          line({ lineNo: 3, mfgDate: '2026-06-30', expiryDate: '2026-06-30' }),
        ],
      }),
      context(),
    );
    expect(issues.map((i) => [i.lineNo, i.code, i.severity])).toEqual([
      [1, 'unit_not_purchasable', 'error'],
      [1, 'location_inactive', 'error'],
      [1, 'expired', 'error'],
      [2, 'made_in_future', 'error'],
      [3, 'expired', 'error'],
      [3, 'made_after_expiry', 'error'],
    ]);
    expect(hasErrors(issues)).toBe(true);
  });

  it('warns of expiry within the threshold, including today', () => {
    expect(checkReceipt(receipt({ lines: [line({ expiryDate: today, mfgDate: null })] }), context())).toEqual([
      expect.objectContaining({ code: 'expires_soon', message: 'Expires in 0 days (within 180)', severity: 'warning' }),
    ]);
    expect(codes(receipt({ lines: [line({ expiryDate: '2027-06-08' })] }))).toEqual(['expires_soon']); // 180 days
    expect(codes(receipt({ lines: [line({ expiryDate: '2027-06-09' })] }))).toEqual([]);
  });

  it('warns when the cost moves more than the setting allows from the last cost', () => {
    const last = (cost: string) => context({ lastCosts: new Map([['p1', cost]]) });
    expect(codes(receipt(), last('4'))).toEqual([]);
    expect(codes(receipt(), last('3.3334'))).toEqual([]); // +19.9 %
    expect(checkReceipt(receipt(), last('3'))).toEqual([
      expect.objectContaining({ code: 'cost_changed', message: '+33.3% against the last cost of 3 per base unit' }),
    ]);
    expect(checkReceipt(receipt(), last('6'))[0]?.message).toBe('-33.3% against the last cost of 6 per base unit');
    // Free goods have no cost to compare.
    expect(codes(receipt({ lines: [line({ paidQty: 0, bonusQty: 5 })] }), last('3'))).toEqual([]);
    const apart = context({ lastCosts: new Map([['p1', '3']]), bonusDilutes: false });
    expect(codes(receipt({ lines: [line({ paidQty: 0, bonusQty: 5 })] }), apart)).toEqual([]);
  });

  it('warns when a selling price is below the new cost of that unit', () => {
    const priced = (prices: { factor: number; price: string }[]) => context({ prices: new Map([['p1', prices]]) });
    expect(
      codes(
        receipt(),
        priced([
          { factor: 1, price: '4' },
          { factor: 10, price: '40' },
        ]),
      ),
    ).toEqual([]);
    expect(
      codes(
        receipt(),
        priced([
          { factor: 1, price: '5' },
          { factor: 10, price: '39.99' },
        ]),
      ),
    ).toEqual(['below_selling_price']);
  });

  it('compares lines with the order: more than still to come, or not on it', () => {
    const issues = checkReceipt(
      receipt({
        orderStatus: 'sent',
        lines: [
          line({ purchaseOrderLineId: 'o1', paidQty: 3 }),
          line({ lineNo: 2, purchaseOrderLineId: 'o1', paidQty: 3, bonusQty: 10 }),
          line({ lineNo: 3 }),
          line({ lineNo: 4, purchaseOrderLineId: 'o2', paidQty: 1 }),
        ],
      }),
      context({ orderLinesRemaining: new Map([['o1', 50]]) }),
    );
    expect(issues.map((i) => [i.lineNo, i.code])).toEqual([
      [3, 'not_on_order'],
      [1, 'more_than_ordered'],
      [4, 'more_than_ordered'],
    ]);
    expect(hasWarnings(issues)).toBe(true);
    expect(hasErrors(issues)).toBe(false);
  });
});

describe('a purchase order after receiving', () => {
  it('is closed when every line has all it asked for, otherwise partly received', () => {
    const lines = [
      { quantity: 5, factor: 100, receivedBaseQty: 500 },
      { quantity: 2, factor: 1, receivedBaseQty: 1 },
    ];
    expect(statusAfterReceiving(lines)).toBe('partially_received');
    expect(statusAfterReceiving([lines[0]!, { ...lines[1]!, receivedBaseQty: 3 }])).toBe('closed');
  });
});
