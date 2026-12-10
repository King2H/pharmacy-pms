import type { LocationKind, StockLot } from '@pms/shared';

/**
 * A lot is expired once its expiry date has passed: a day expiry is good through that day, a month expiry through
 * the last day of the month (which is how it is stored).
 */
export const isExpired = (expiryDate: string, today: string) => expiryDate < today;

/** What may be sold today: at a sellable location, from a batch nobody blocked or recalled, not expired. */
export function isSellable(
  lot: { expiryDate: string; batchStatus: StockLot['batchStatus']; location: { kind: LocationKind } },
  today: string,
): boolean {
  return lot.location.kind === 'sellable' && lot.batchStatus === 'ok' && !isExpired(lot.expiryDate, today);
}
