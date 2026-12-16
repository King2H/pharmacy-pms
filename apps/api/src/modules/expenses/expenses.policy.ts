import type { ExpenseStatus, RecordExpenseRequest } from '@pms/shared';

/** What the recorder may do: finance.manage records any expense; expenses.record only cash from their own drawer. */
export interface ExpenseRecorder {
  userId: string;
  managesFinance: boolean;
  readsAll: boolean;
}

/**
 * Why a recorder without finance.manage may not record this expense, or null when they may: they pay cash from
 * their own open shift's drawer, today.
 */
export function drawerOnlyRefusal(
  recorder: ExpenseRecorder,
  input: Pick<RecordExpenseRequest, 'method' | 'fromDrawer' | 'expenseDate'>,
  today: string,
): 'not_drawer_cash' | 'not_today' | null {
  if (recorder.managesFinance) return null;
  if (input.method !== 'cash' || !input.fromDrawer) return 'not_drawer_cash';
  if (input.expenseDate !== null && input.expenseDate !== today) return 'not_today';
  return null;
}

/** Whether the reader may open this expense: a finance or report reader, or the one who recorded it. */
export function maySeeExpense(reader: ExpenseRecorder, expense: { createdBy: { id: string } }): boolean {
  return reader.managesFinance || reader.readsAll || expense.createdBy.id === reader.userId;
}

/** Why an expense cannot be voided, or null: only a posted expense, in a business day still open. */
export function voidRefusal(
  expense: { status: ExpenseStatus; expenseDate: string },
  closedThrough: string | null,
): 'voided' | 'day_closed' | null {
  if (expense.status !== 'posted') return 'voided';
  if (closedThrough !== null && expense.expenseDate <= closedThrough) return 'day_closed';
  return null;
}
