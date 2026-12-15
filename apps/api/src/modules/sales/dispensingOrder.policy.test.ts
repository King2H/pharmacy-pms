import { describe, expect, it } from 'vitest';
import { orderActionAllowed, type DispensingOrderAction } from './dispensingOrder.policy.js';

const RX = '01a278e0-0000-7000-8000-000000000001';
const allowed = (prescriptionId: string | null) =>
  (['open', 'verified', 'paid', 'cancelled'] as const).map((status) =>
    (['verify', 'cancel', 'pay'] as DispensingOrderAction[]).filter((action) =>
      orderActionAllowed({ status, prescriptionId }, action),
    ),
  );

describe('what may be done to a dispensing order (#113)', () => {
  it('verifies an open order that dispenses a prescription, and pays it only once verified', () => {
    expect(allowed(RX)).toEqual([['verify', 'cancel'], ['cancel', 'pay'], [], []]);
  });

  it('pays an open order that dispenses no prescription: there is nothing to verify', () => {
    expect(allowed(null)).toEqual([['cancel', 'pay'], ['cancel', 'pay'], [], []]);
  });
});
