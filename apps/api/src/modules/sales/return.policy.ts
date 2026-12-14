import { Money } from '@pms/shared';

/**
 * What returning `quantity` more of a sale line gives back, after `before` were returned: the line's share of what it
 * was sold for and of the tax in it. Shares are taken cumulatively (what n returned are worth, less what the earlier
 * ones were), so however the line comes back, in one return or many, the refunds add up to its total exactly.
 */
export function returnShare(
  line: { lineTotal: string; taxAmount: string; quantity: number },
  before: number,
  quantity: number,
): { amount: Money; taxAmount: Money } {
  const share = (value: string, count: number) => Money.of(value).times(count).dividedBy(line.quantity).round();
  const worth = (value: string) => share(value, before + quantity).minus(share(value, before));
  return { amount: worth(line.lineTotal), taxAmount: worth(line.taxAmount) };
}

/** A lot a sale line took, and how much of it earlier returns brought back. */
export interface SoldLot {
  id: string;
  quantity: number;
  returned: number;
}

/**
 * Which of a line's lots `baseQuantity` comes back from: each up to what it gave less what came back of it, in the
 * order the sale took them. Null when the lots cannot cover it (more than was sold).
 */
export function lotsToReturn<L extends SoldLot>(
  lots: readonly L[],
  baseQuantity: number,
): { lot: L; quantity: number }[] | null {
  const taken: { lot: L; quantity: number }[] = [];
  let left = baseQuantity;
  for (const lot of lots) {
    if (left === 0) break;
    const quantity = Math.min(lot.quantity - lot.returned, left);
    if (quantity <= 0) continue;
    taken.push({ lot, quantity });
    left -= quantity;
  }
  return left === 0 ? taken : null;
}

/**
 * The sale's cash rounding is given back with the return that leaves nothing of it unreturned, so a sale returned in
 * full refunds exactly its total; unless that would make the refund negative, when the cents stay where they are.
 */
export function returnRounding(subtotal: Money, saleRounding: string, completesSale: boolean): Money {
  if (!completesSale) return Money.zero;
  const rounding = Money.of(saleRounding);
  return subtotal.plus(rounding).isNegative() ? Money.zero : rounding;
}
