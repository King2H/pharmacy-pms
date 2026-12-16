import { Money } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import {
  ageSales,
  allocateOldestFirst,
  allocationRefusal,
  counterRefusal,
  creditLeft,
  dueDate,
  maySeePayment,
  voidRefusal,
} from './receivables.policy.js';

const open = [
  { saleId: 'a', number: 'S-1', businessDate: '2026-01-05', owed: '100.00' },
  { saleId: 'b', number: 'S-2', businessDate: '2026-02-10', owed: '250.50' },
  { saleId: 'c', number: 'S-3', businessDate: '2026-03-01', owed: '40.00' },
];
const shown = (lines: { saleId: string; amount: Money }[]) => lines.map((l) => [l.saleId, l.amount.toFixed()]);

describe('creditLeft', () => {
  it('is the limit less the balance, never below zero', () => {
    expect(creditLeft('1000.00', '250.50').toFixed()).toBe('749.50');
    expect(creditLeft('1000.00', '0').toFixed()).toBe('1000.00');
    expect(creditLeft('500.00', '600.00').toFixed()).toBe('0.00');
    expect(creditLeft('0.00', '-20.00').toFixed()).toBe('20.00'); // money on account may be used
  });
});

describe('allocateOldestFirst', () => {
  it('settles the oldest sales first, each up to what it owes', () => {
    expect(shown(allocateOldestFirst(Money.of('300'), open))).toEqual([
      ['a', '100.00'],
      ['b', '200.00'],
    ]);
    expect(shown(allocateOldestFirst(Money.of('390.50'), open))).toEqual([
      ['a', '100.00'],
      ['b', '250.50'],
      ['c', '40.00'],
    ]);
  });

  it('keeps what no sale owes on account, and skips a sale that owes nothing', () => {
    expect(shown(allocateOldestFirst(Money.of('50'), [{ ...open[0]!, owed: '0' }, open[2]!]))).toEqual([
      ['c', '40.00'],
    ]);
    expect(allocateOldestFirst(Money.zero, open)).toEqual([]);
  });
});

describe('allocationRefusal', () => {
  it('takes allocations to open sales within what each owes and the payment has left', () => {
    expect(
      allocationRefusal(
        [
          { saleId: 'b', amount: '250.50' },
          { saleId: 'a', amount: '10' },
        ],
        open,
        Money.of('300'),
      ),
    ).toBeNull();
  });

  it('refuses a sale that is not open, more than a sale owes, or more than is left', () => {
    expect(allocationRefusal([{ saleId: 'x', amount: '1' }], open, Money.of('300'))).toEqual({
      kind: 'not_open',
      index: 0,
    });
    expect(
      allocationRefusal(
        [
          { saleId: 'a', amount: '10' },
          { saleId: 'c', amount: '40.01' },
        ],
        open,
        Money.of('300'),
      ),
    ).toEqual({ kind: 'over_owed', index: 1, number: 'S-3', owed: '40.00' });
    expect(
      allocationRefusal(
        [
          { saleId: 'a', amount: '100' },
          { saleId: 'c', amount: '40' },
        ],
        open,
        Money.of('120'),
      ),
    ).toEqual({ kind: 'over_available', available: '120.00' });
  });
});

describe('who records, reads and voids payments', () => {
  const finance = { userId: 'f', managesFinance: true, readsAll: false };
  const seller = { userId: 's', managesFinance: false, readsAll: false };
  const auditor = { userId: 'r', managesFinance: false, readsAll: true };

  it('lets a seller take a payment today only', () => {
    expect(counterRefusal(seller, { paymentDate: null }, '2026-03-10')).toBeNull();
    expect(counterRefusal(seller, { paymentDate: '2026-03-10' }, '2026-03-10')).toBeNull();
    expect(counterRefusal(seller, { paymentDate: '2026-03-09' }, '2026-03-10')).toBe('not_today');
    expect(counterRefusal(finance, { paymentDate: '2026-03-01' }, '2026-03-10')).toBeNull();
  });

  it('shows a seller only the payments they took', () => {
    expect(maySeePayment(seller, { createdBy: { id: 's' } })).toBe(true);
    expect(maySeePayment(seller, { createdBy: { id: 'f' } })).toBe(false);
    expect(maySeePayment(finance, { createdBy: { id: 's' } })).toBe(true);
    expect(maySeePayment(auditor, { createdBy: { id: 's' } })).toBe(true);
  });

  it('voids a posted payment in an open day only', () => {
    expect(voidRefusal({ status: 'posted', paymentDate: '2026-03-10' }, '2026-03-09')).toBeNull();
    expect(voidRefusal({ status: 'posted', paymentDate: '2026-03-10' }, null)).toBeNull();
    expect(voidRefusal({ status: 'posted', paymentDate: '2026-03-09' }, '2026-03-09')).toBe('day_closed');
    expect(voidRefusal({ status: 'voided', paymentDate: '2026-03-10' }, null)).toBe('voided');
  });
});

describe('ageing', () => {
  it('dates what is due by the payment terms', () => {
    expect(dueDate('2026-01-05', 30)).toBe('2026-02-04');
    expect(dueDate('2026-01-05', 0)).toBe('2026-01-05');
  });

  it('puts what each sale owes in the bucket of its days past due', () => {
    const buckets = ageSales(
      [
        { businessDate: '2026-03-01', owed: '10' }, // due 03-31: not yet due
        { businessDate: '2026-02-20', owed: '20' }, // due 03-22: 9 days late
        { businessDate: '2026-01-20', owed: '30' }, // due 02-19: 40 days late
        { businessDate: '2025-12-15', owed: '40' }, // due 01-14: 76 days late
        { businessDate: '2025-10-01', owed: '50' }, // due 10-31: 151 days late
        { businessDate: '2025-10-02', owed: '5.50' },
      ],
      30,
      '2026-03-31',
    );
    expect(Object.fromEntries(Object.entries(buckets).map(([key, value]) => [key, value.toFixed()]))).toEqual({
      current: '10.00',
      days1To30: '20.00',
      days31To60: '30.00',
      days61To90: '40.00',
      over90: '55.50',
    });
  });
});
