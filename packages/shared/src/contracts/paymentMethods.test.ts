import { describe, expect, it } from 'vitest';
import {
  CreatePaymentMethodRequestSchema,
  PaymentMethodQuerySchema,
  UpdatePaymentMethodRequestSchema,
} from './paymentMethods.js';

describe('Payment method requests', () => {
  it('reads a new method with its defaults, the code in capitals', () => {
    expect(CreatePaymentMethodRequestSchema.parse({ code: 'm-pesa', nameEn: 'M-PESA', kind: 'mobile_money' })).toEqual({
      code: 'M-PESA',
      nameEn: 'M-PESA',
      nameAm: null,
      kind: 'mobile_money',
      requiresReference: false,
      sortOrder: 100,
    });
  });

  it('refuses a reference for cash and credit', () => {
    const result = CreatePaymentMethodRequestSchema.safeParse({
      code: 'CASH2',
      nameEn: 'Cash',
      kind: 'cash',
      requiresReference: true,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['requiresReference']);
  });

  it('changes at least one field, never the code or kind', () => {
    expect(UpdatePaymentMethodRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdatePaymentMethodRequestSchema.parse({ nameAm: '', kind: 'card' })).toEqual({ nameAm: null });
    expect(UpdatePaymentMethodRequestSchema.safeParse({ sortOrder: 1000 }).success).toBe(false);
  });

  it('lists active methods by default', () => {
    expect(PaymentMethodQuerySchema.parse({})).toEqual({ status: 'active' });
    expect(UpdatePaymentMethodRequestSchema.parse({ nameAm: ' ቴሌብር ' })).toEqual({ nameAm: 'ቴሌብር' });
  });
});
