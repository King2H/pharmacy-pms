import { describe, expect, it } from 'vitest';
import { drawerOnlyRefusal, maySeeExpense, voidRefusal } from './expenses.policy.js';

const cashier = { userId: 'u1', managesFinance: false, readsAll: false };
const finance = { userId: 'u2', managesFinance: true, readsAll: false };
const today = '2026-12-16';

describe('Expense policy', () => {
  it('lets finance record any expense', () => {
    expect(drawerOnlyRefusal(finance, { method: 'cheque', fromDrawer: false, expenseDate: '2026-12-01' }, today)).toBe(
      null,
    );
  });

  it('lets others record only cash from their drawer, today', () => {
    expect(drawerOnlyRefusal(cashier, { method: 'cash', fromDrawer: true, expenseDate: null }, today)).toBe(null);
    expect(drawerOnlyRefusal(cashier, { method: 'cash', fromDrawer: true, expenseDate: today }, today)).toBe(null);
    expect(drawerOnlyRefusal(cashier, { method: 'cash', fromDrawer: false, expenseDate: null }, today)).toBe(
      'not_drawer_cash',
    );
    expect(drawerOnlyRefusal(cashier, { method: 'mobile_money', fromDrawer: false, expenseDate: null }, today)).toBe(
      'not_drawer_cash',
    );
    expect(drawerOnlyRefusal(cashier, { method: 'cash', fromDrawer: true, expenseDate: '2026-12-15' }, today)).toBe(
      'not_today',
    );
  });

  it('shows an expense to readers and to the one who recorded it', () => {
    expect(maySeeExpense(cashier, { createdBy: { id: 'u1' } })).toBe(true);
    expect(maySeeExpense(cashier, { createdBy: { id: 'u3' } })).toBe(false);
    expect(maySeeExpense({ ...cashier, readsAll: true }, { createdBy: { id: 'u3' } })).toBe(true);
    expect(maySeeExpense(finance, { createdBy: { id: 'u3' } })).toBe(true);
  });

  it('voids only a posted expense of an open day', () => {
    expect(voidRefusal({ status: 'posted', expenseDate: today }, null)).toBe(null);
    expect(voidRefusal({ status: 'posted', expenseDate: today }, '2026-12-15')).toBe(null);
    expect(voidRefusal({ status: 'posted', expenseDate: '2026-12-15' }, '2026-12-15')).toBe('day_closed');
    expect(voidRefusal({ status: 'voided', expenseDate: today }, null)).toBe('voided');
  });
});
