import { Money, type PurchaseSummary, type PurchaseSummaryQuery } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import {
  findPurchaseSummaryRows,
  findPurchaseSummaryTotals,
  type PurchaseSummaryRow,
} from './purchaseSummary.repository.js';

type Figures = Omit<PurchaseSummaryRow, 'id' | 'code' | 'name'>;

/** The figures as shown: money to two places, and the net worked out from the unrounded amounts. */
function figures(row: Figures): PurchaseSummary['totals'] {
  const paid = Money.of(row.paidTotal);
  const returned = Money.of(row.returnedValue);
  return {
    receipts: row.receipts,
    paidBaseUnits: row.paidBaseUnits,
    bonusBaseUnits: row.bonusBaseUnits,
    paidTotal: paid.toFixed(2),
    returns: row.returns,
    returnedBaseUnits: row.returnedBaseUnits,
    returnedValue: returned.toFixed(2),
    netTotal: paid.minus(returned).toFixed(2),
  };
}

/**
 * Use case: what the branch bought in a period, by supplier or by product (#140, FR-RPT), with what went back to
 * suppliers, read from posted receipts and supplier returns. Largest net first; the totals count each document once.
 */
export async function purchaseSummary(
  db: Queryable,
  branchId: string,
  query: PurchaseSummaryQuery,
): Promise<PurchaseSummary> {
  const rows = await findPurchaseSummaryRows(db, branchId, query);
  const totals = await findPurchaseSummaryTotals(db, branchId, query);
  const shown = rows.map((row) => ({ id: row.id, code: row.code, name: row.name, ...figures(row) }));
  shown.sort((a, b) => Money.of(b.netTotal).compare(Money.of(a.netTotal)) || a.name.localeCompare(b.name));
  return { from: query.from, to: query.to, by: query.by, rows: shown, totals: figures(totals) };
}
