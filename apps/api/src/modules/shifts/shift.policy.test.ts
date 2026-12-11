import { describe, expect, it } from 'vitest';
import { maySee, mayWork, showsExpected, type ShiftViewer } from './shift.policy.js';

const cashier: ShiftViewer = { userId: 'u1', managesShifts: false, readsAll: false };
const auditor: ShiftViewer = { userId: 'u2', managesShifts: false, readsAll: true };
const manager: ShiftViewer = { userId: 'u3', managesShifts: true, readsAll: true };

describe('shift policy', () => {
  it('lets a cashier see and work only their own shift', () => {
    expect(maySee(cashier, { userId: 'u1' })).toBe(true);
    expect(maySee(cashier, { userId: 'u9' })).toBe(false);
    expect(mayWork(cashier, { userId: 'u1' })).toBe(true);
    expect(mayWork(cashier, { userId: 'u9' })).toBe(false);
  });

  it('lets an auditor read every shift but work none of them', () => {
    expect(maySee(auditor, { userId: 'u9' })).toBe(true);
    expect(mayWork(auditor, { userId: 'u9' })).toBe(false);
  });

  it('lets a manager close anyone’s shift', () => {
    expect(mayWork(manager, { userId: 'u9' })).toBe(true);
  });

  it('keeps the count blind for the cashier until the close', () => {
    expect(showsExpected(cashier, { status: 'open' })).toBe(false);
    expect(showsExpected(cashier, { status: 'closed' })).toBe(true);
    expect(showsExpected(auditor, { status: 'open' })).toBe(true);
  });
});
