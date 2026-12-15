import type { DispensingOrderStatus } from '@pms/shared';

export type DispensingOrderAction = 'verify' | 'cancel' | 'pay';

/**
 * What may be done to a dispensing order (#113): a pharmacist verifies an open order that dispenses a prescription
 * (one that dispenses none has nothing to verify); an order is cancelled until it is paid; and it is paid once
 * verified, or while open when it dispenses no prescription.
 */
export function orderActionAllowed(
  order: { status: DispensingOrderStatus; prescriptionId: string | null },
  action: DispensingOrderAction,
): boolean {
  switch (action) {
    case 'verify':
      return order.status === 'open' && order.prescriptionId !== null;
    case 'cancel':
      return order.status === 'open' || order.status === 'verified';
    case 'pay':
      return order.status === 'verified' || (order.status === 'open' && order.prescriptionId === null);
  }
}
