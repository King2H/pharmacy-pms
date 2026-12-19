import { Money } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import {
  ageing,
  ageingBucket,
  assertCanVoid,
  checkAllocations,
  daysOverdue,
  dueDate,
  dueSoon,
  invoiceStatus,
  type InvoiceToSettle,
  openBalance,
  planPayment,
  returnCredit,
} from './payables.policy.js';

const invoice = (overrides: Partial<InvoiceToSettle> = {}): InvoiceToSettle => ({
  id: 'i1',
  supplierId: 's1',
  subtotal: '22500.00',
  amount: '25875.00',
  paid: '0.00',
  credited: '0.00',
  ...overrides,
});

describe('payables policy', () => {
  it('falls due after the payment terms', () => {
    expect(dueDate('2026-12-10', 0)).toBe('2026-12-10');
    expect(dueDate('2026-12-10', 30)).toBe('2027-01-09');
  });

  it('works out what is open and the status', () => {
    expect(openBalance(invoice({ paid: '1000', credited: '875' })).toFixed(2)).toBe('24000.00');
    expect(invoiceStatus(invoice())).toBe('open');
    expect(invoiceStatus(invoice({ credited: '0.01' }))).toBe('partially_paid');
    expect(invoiceStatus(invoice({ paid: '25000', credited: '875' }))).toBe('paid');
  });

  it('counts days overdue only while something is open', () => {
    const due = { ...invoice(), dueDate: '2026-12-01' };
    expect(daysOverdue(due, '2026-11-30')).toBe(0);
    expect(daysOverdue(due, '2026-12-01')).toBe(0);
    expect(daysOverdue(due, '2026-12-11')).toBe(10);
    expect(daysOverdue({ ...due, paid: '25875' }, '2026-12-11')).toBe(0);
  });

  it('puts an invoice in its ageing bucket', () => {
    expect(ageingBucket('2026-12-10', '2026-12-10')).toBe('current');
    expect(ageingBucket('2026-12-10', '2026-12-11')).toBe('days1To30');
    expect(ageingBucket('2026-12-10', '2027-01-09')).toBe('days1To30');
    expect(ageingBucket('2026-12-10', '2027-01-10')).toBe('days31To60');
    expect(ageingBucket('2026-12-10', '2027-02-08')).toBe('days31To60');
    expect(ageingBucket('2026-12-10', '2027-02-09')).toBe('days61To90');
    expect(ageingBucket('2026-12-10', '2027-03-10')).toBe('days61To90');
    expect(ageingBucket('2026-12-10', '2027-03-11')).toBe('over90');
  });

  it('ages by supplier, leaving out what is settled', () => {
    const { suppliers, totals } = ageing(
      [
        { supplierId: 'a', dueDate: '2026-12-20', open: Money.of('100') },
        { supplierId: 'a', dueDate: '2026-08-01', open: Money.of('50.50') },
        { supplierId: 'b', dueDate: '2026-11-20', open: Money.of('10') },
        { supplierId: 'b', dueDate: '2026-11-20', open: Money.zero },
      ],
      '2026-12-10',
    );
    const a = suppliers.get('a')!;
    expect([a.invoices, a.current.toFixed(2), a.over90.toFixed(2), a.total.toFixed(2)]).toEqual([
      2,
      '100.00',
      '50.50',
      '150.50',
    ]);
    expect(suppliers.get('b')!.invoices).toBe(1);
    expect(suppliers.get('b')!.days1To30.toFixed(2)).toBe('10.00');
    expect(totals.total.toFixed(2)).toBe('160.50');
    expect(totals.days31To60.toFixed(2)).toBe('0.00');
  });

  it('checks allocations against the supplier and what is open', () => {
    const invoices = new Map([
      ['i1', invoice({ paid: '25000' })],
      ['i2', invoice({ id: 'i2', supplierId: 's2' })],
    ]);
    expect(checkAllocations('s1', [{ index: 0, invoiceId: 'i1', amount: '875' }], invoices)).toBeNull();
    expect(checkAllocations('s1', [{ index: 0, invoiceId: 'i1', amount: '875.01' }], invoices)).toEqual({
      index: 0,
      kind: 'exceeds_open',
      open: '875.00',
    });
    expect(checkAllocations('s1', [{ index: 1, invoiceId: 'i2', amount: '1' }], invoices)).toEqual({
      index: 1,
      kind: 'other_supplier',
    });
    expect(checkAllocations('s1', [{ index: 2, invoiceId: 'i9', amount: '1' }], invoices)).toEqual({
      index: 2,
      kind: 'unknown_invoice',
    });
  });

  it('plans a payment with or without withholding', () => {
    const invoices = new Map([
      ['i1', invoice()],
      ['i2', invoice({ id: 'i2', subtotal: '900.00', amount: '900.00' })],
    ]);
    const allocations = [
      { invoiceId: 'i1', amount: '12937.50' },
      { invoiceId: 'i2', amount: '900' },
    ];
    const plain = planPayment(allocations, invoices, null);
    expect([plain.amount.toFixed(2), plain.withholding.toFixed(2), plain.paid.toFixed(2)]).toEqual([
      '13837.50',
      '0.00',
      '13837.50',
    ]);
    const withheld = planPayment(allocations, invoices, { ratePercent: '3', threshold: '20000' });
    // Half the large invoice settled: 3% of half of 22,500. The small one is under the threshold.
    expect(withheld.allocations.map((a) => a.withholding.toFixed(2))).toEqual(['337.50', '0.00']);
    expect(withheld.paid.toFixed(2)).toBe('13500.00');
    expect(() => planPayment([{ invoiceId: 'i9', amount: '1' }], invoices, null)).toThrow('was not read');
  });

  it('voids a document only once', () => {
    expect(() => assertCanVoid('SUPPLIER_PAYMENT_STATUS', 'posted')).not.toThrow();
    expect(() => assertCanVoid('SUPPLIER_CREDIT_NOTE_STATUS', 'voided')).toThrow(
      expect.objectContaining({ code: 'SUPPLIER_CREDIT_NOTE_STATUS' }),
    );
  });

  it('credits a return at cost plus the invoice’s VAT share, up to what is open', () => {
    const vat15 = { subtotal: '22500.00', taxAmount: '3375.00' };
    const full = returnCredit(Money.of('1000.0049'), vat15, Money.of('25875.00'));
    expect([full.due, full.amount, full.taxAmount].map((m) => m.toFixed(2))).toEqual(['1150.00', '1150.00', '150.00']);
    const part = returnCredit(Money.of('1000'), vat15, Money.of('575.00'));
    expect([part.due, part.amount, part.taxAmount].map((m) => m.toFixed(2))).toEqual(['1150.00', '575.00', '75.00']);
    const paid = returnCredit(Money.of('1000'), vat15, Money.zero);
    expect([paid.due, paid.amount, paid.taxAmount].map((m) => m.toFixed(2))).toEqual(['1150.00', '0.00', '0.00']);
    const noVat = returnCredit(Money.of('80.50'), { subtotal: '500.00', taxAmount: '0.00' }, Money.of('500'));
    expect([noVat.due, noVat.taxAmount].map((m) => m.toFixed(2))).toEqual(['80.50', '0.00']);
    expect(returnCredit(Money.of('5'), { subtotal: '0.00', taxAmount: '0.00' }, Money.of('1')).due.toFixed(2)).toBe(
      '5.00',
    );
  });
});

describe('dueSoon', () => {
  const invoice = (dueDate: string, open: string) => ({ supplierId: 's', dueDate, open: Money.of(open) });
  it('splits what is open into overdue and due by the end of the week, leaving later and settled ones out', () => {
    const { overdue, dueThisWeek } = dueSoon(
      [
        invoice('2026-12-10', '100.00'), // overdue
        invoice('2026-12-18', '50.50'), // overdue by a day
        invoice('2026-12-19', '20.00'), // due today
        invoice('2026-12-25', '30.00'), // due on the last day of the week
        invoice('2026-12-26', '999.00'), // later
        invoice('2026-12-01', '0.00'), // settled
      ],
      '2026-12-19',
      '2026-12-25',
    );
    expect([overdue.count, overdue.amount.toFixed(2)]).toEqual([2, '150.50']);
    expect([dueThisWeek.count, dueThisWeek.amount.toFixed(2)]).toEqual([2, '50.00']);
  });
});
