import { describe, expect, it } from 'vitest';
import {
  CashMovementRequestSchema,
  CloseShiftRequestSchema,
  CreateCashDrawerRequestSchema,
  OpenShiftRequestSchema,
  ShiftQuerySchema,
  UpdateCashDrawerRequestSchema,
} from './shifts.js';

const drawerId = '00000000-0000-4000-8000-000000000001';

describe('Shift requests', () => {
  it('opens a shift with a float, never below zero', () => {
    expect(OpenShiftRequestSchema.parse({ drawerId, openingFloat: ' 500.50 ' })).toEqual({
      drawerId,
      openingFloat: '500.50',
    });
    expect(OpenShiftRequestSchema.safeParse({ drawerId, openingFloat: '-1' }).success).toBe(false);
    expect(OpenShiftRequestSchema.safeParse({ drawerId, openingFloat: 'ten' }).success).toBe(false);
  });

  it('moves more than zero birr, with a reason', () => {
    expect(CashMovementRequestSchema.parse({ kind: 'pay_out', amount: '20', reason: ' Taxi ' })).toEqual({
      kind: 'pay_out',
      amount: '20',
      reason: 'Taxi',
    });
    expect(CashMovementRequestSchema.safeParse({ kind: 'pay_in', amount: '0', reason: 'x' }).success).toBe(false);
    expect(CashMovementRequestSchema.safeParse({ kind: 'pay_in', amount: '5', reason: '' }).success).toBe(false);
  });

  it('closes with a count of known notes and coins, an empty note as none', () => {
    expect(CloseShiftRequestSchema.parse({ denominations: { '200': 2, '0.05': 1 }, varianceNote: ' ' })).toEqual({
      denominations: { '200': 2, '0.05': 1 },
      varianceNote: null,
    });
    expect(CloseShiftRequestSchema.parse({ denominations: {}, varianceNote: 'Short' }).varianceNote).toBe('Short');
    expect(CloseShiftRequestSchema.safeParse({ denominations: { '3': 1 } }).success).toBe(false);
    expect(CloseShiftRequestSchema.safeParse({ denominations: { '10': -1 } }).success).toBe(false);
  });

  it('names a drawer and changes at least one thing about it', () => {
    expect(CreateCashDrawerRequestSchema.parse({ name: ' Till 1 ' })).toEqual({ name: 'Till 1' });
    expect(UpdateCashDrawerRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateCashDrawerRequestSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });

  it('lists every shift, a page at a time, by default', () => {
    expect(ShiftQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
  });
});
