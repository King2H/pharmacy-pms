import { Money, type PermissionCode, type PnlScope } from '@pms/shared';

/** Whose sales a reader sees, and where. */
export interface SalesReach {
  sellerId: string | null;
  scope: PnlScope;
  ownSalesOnly: boolean;
}

/**
 * Report and finance readers see every seller's sales, in the branch or all branches. A seller with no more than
 * pos.sell sees their own sales in the signed-in branch, whatever was asked, so a cashier can check their takings.
 */
export function salesReach(
  reader: { userId: string; permissions: readonly PermissionCode[] },
  scope: PnlScope,
): SalesReach {
  const readsAll = reader.permissions.includes('reports.all') || reader.permissions.includes('finance.manage');
  return readsAll
    ? { sellerId: null, scope, ownSalesOnly: false }
    : { sellerId: reader.userId, scope: 'branch', ownSalesOnly: true };
}

/** The period's net sales: the rows' sales less returns, with cash rounding (the P&L's figure). */
export function netSalesOf(totals: { sales: string; returns: string; rounding: string }): string {
  return Money.of(totals.sales).minus(Money.of(totals.returns)).plus(Money.of(totals.rounding)).toFixed(2);
}
