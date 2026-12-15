import { describe, expect, it } from 'vitest';
import {
  assertCanCount,
  assertMayCancel,
  assertMayReview,
  controlledSignOffProblem,
  countKind,
  countMovement,
  maySeeExpected,
} from './count.policy.js';

const codeOf = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return null;
};

describe('count policy', () => {
  it('counts while open, reviews once submitted, and never changes a finished count', () => {
    expect(codeOf(() => assertCanCount('count', 'open'))).toBeNull();
    expect(codeOf(() => assertCanCount('submit', 'open'))).toBeNull();
    expect(codeOf(() => assertCanCount('reopen', 'submitted'))).toBeNull();
    expect(codeOf(() => assertCanCount('post', 'submitted'))).toBeNull();
    expect(codeOf(() => assertCanCount('cancel', 'submitted'))).toBeNull();
    expect(codeOf(() => assertCanCount('count', 'submitted'))).toBe('STOCK_COUNT_STATUS');
    expect(codeOf(() => assertCanCount('post', 'open'))).toBe('STOCK_COUNT_STATUS');
    expect(codeOf(() => assertCanCount('cancel', 'posted'))).toBe('STOCK_COUNT_STATUS');
    expect(() => assertCanCount('reopen', 'cancelled')).toThrow('A cancelled stock count cannot be reopened');
  });

  it('lets only a reviewer cancel a count under review', () => {
    expect(codeOf(() => assertMayCancel('open', ['inventory.adjust']))).toBeNull();
    expect(codeOf(() => assertMayCancel('submitted', ['inventory.adjust']))).toBe('FORBIDDEN');
    expect(codeOf(() => assertMayCancel('submitted', ['inventory.adjust_approve']))).toBeNull();
  });

  it('refuses a reviewer who started or counted the count', () => {
    expect(codeOf(() => assertMayReview('r', 's', ['c']))).toBeNull();
    expect(codeOf(() => assertMayReview('s', 's', ['c']))).toBe('STOCK_COUNT_REVIEWER');
    expect(codeOf(() => assertMayReview('c', 's', ['c']))).toBe('STOCK_COUNT_REVIEWER');
  });

  it('keeps counting blind', () => {
    expect(maySeeExpected('open', ['inventory.adjust_approve'])).toBe(false);
    expect(maySeeExpected('submitted', ['inventory.adjust'])).toBe(false);
    expect(maySeeExpected('submitted', ['inventory.adjust_approve'])).toBe(true);
    expect(maySeeExpected('posted', ['reports.stock'])).toBe(true);
    expect(maySeeExpected('submitted', ['rx.controlled'])).toBe(true);
  });

  it('has a pharmacist who neither started nor counted sign off the controlled lines, explaining a difference', () => {
    const count = { signerId: 'p', startedBy: 's', counterIds: ['c'], controlledLines: 2, controlledVariances: 0 };
    expect(controlledSignOffProblem({ ...count, note: null })).toBeNull();
    expect(controlledSignOffProblem({ ...count, controlledLines: 0, note: null })?.code).toBe('NOTHING_CONTROLLED');
    expect(controlledSignOffProblem({ ...count, signerId: 's', note: null })?.code).toBe('STOCK_COUNT_REVIEWER');
    expect(controlledSignOffProblem({ ...count, signerId: 'c', note: null })?.code).toBe('STOCK_COUNT_REVIEWER');
    expect(controlledSignOffProblem({ ...count, controlledVariances: 1, note: null })?.code).toBe('NOTE_REQUIRED');
    expect(controlledSignOffProblem({ ...count, controlledVariances: 1, note: 'Broken' })).toBeNull();
  });

  it('calls a count of everything full and anything narrower a cycle count', () => {
    expect(countKind({ locationId: null, categoryId: null, products: 0 })).toBe('full');
    expect(countKind({ locationId: 'l', categoryId: null, products: 0 })).toBe('cycle');
    expect(countKind({ locationId: null, categoryId: 'c', products: 0 })).toBe('cycle');
    expect(countKind({ locationId: null, categoryId: null, products: 2 })).toBe('cycle');
  });

  it('reconciles a count with what moved since it was counted', () => {
    // Counted 8 where the ledger held 10; 3 sold since: the balance is 7, and 2 go.
    expect(countMovement({ counted: 8, expected: 10, balance: 7 })).toEqual({ variance: -2 });
    expect(countMovement({ counted: 12, expected: 10, balance: 7 })).toEqual({ variance: 2 });
    expect(countMovement({ counted: 5, expected: 5, balance: 0 })).toEqual({ variance: 0 });
    // Counted 2 where the ledger held 10; 9 sold since: the 2 counted cannot cover them.
    expect(countMovement({ counted: 2, expected: 10, balance: 1 })).toEqual({
      problem: 'More left since it was counted than the count found: count it again',
    });
  });
});
