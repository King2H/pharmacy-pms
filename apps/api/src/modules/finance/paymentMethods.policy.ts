import {
  SINGLE_PAYMENT_METHOD_KINDS,
  UNREFERENCED_PAYMENT_METHOD_KINDS,
  type PaymentMethod,
  type PaymentMethodKind,
} from '@pms/shared';

/** What is wrong with a payment method as it would be after a change, if anything: field and message. */
export function paymentMethodProblem(method: {
  kind: PaymentMethodKind;
  requiresReference: boolean;
  isActive: boolean;
}): { field: keyof PaymentMethod; message: string } | null {
  if (UNREFERENCED_PAYMENT_METHOD_KINDS.includes(method.kind) && method.requiresReference) {
    return { field: 'requiresReference', message: 'Cash and credit payments take no reference' };
  }
  if (method.kind === 'cash' && !method.isActive) {
    return { field: 'isActive', message: 'Cash cannot be switched off: every shift counts it' };
  }
  return null;
}

/** Whether there may be only one method of this kind. */
export const singleOfKind = (kind: PaymentMethodKind) => SINGLE_PAYMENT_METHOD_KINDS.includes(kind);
