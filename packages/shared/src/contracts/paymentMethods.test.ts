import { describe, expect, it } from 'vitest';
import {
  CreatePaymentMethodRequestSchema,
  PaymentMethodQuerySchema,
  UpdatePaymentMethodRequestSchema,
  paymentReferenceKey,
} from './paymentMethods.js';

describe('Payment method requests', () => {
  it('reads a new method with its defaults, the code in capitals', () => {
    expect(CreatePaymentMethodRequestSchema.parse({ code: 'm-pesa', nameEn: 'M-PESA', kind: 'mobile_money' })).toEqual({
      code: 'M-PESA',
      nameEn: 'M-PESA',
      nameAm: null,
      kind: 'mobile_money',
      requiresReference: true,
      sortOrder: 100,
    });
  });

  it('requires a reference by default for every kind but cash and credit; a card too (#122)', () => {
    const create = (kind: string, more: object = {}) =>
      CreatePaymentMethodRequestSchema.parse({ code: 'X1', nameEn: 'X', kind, ...more }).requiresReference;
    expect(create('card')).toBe(true);
    expect(create('bank_transfer')).toBe(true);
    expect(create('card', { requiresReference: false })).toBe(false);
    expect(create('cash')).toBe(false);
    expect(create('credit')).toBe(false);
  });

  it('compares references without case or spacing (#122)', () => {
    expect(paymentReferenceKey(' abc 12\t3 ')).toBe('ABC123');
    expect(paymentReferenceKey('8FK2-91')).toBe('8FK2-91');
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
