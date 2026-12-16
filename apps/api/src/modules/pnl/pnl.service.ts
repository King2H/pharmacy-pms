import {
  PNL_COST_LINES,
  type PermissionCode,
  type ProfitAndLoss,
  type ProfitAndLossDocuments,
  type ProfitAndLossDocumentsQuery,
  type ProfitAndLossQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { profitAndLoss } from './pnl.policy.js';
import {
  findCostOfSales,
  findExpenses,
  findLineDocuments,
  findPurchaseVat,
  findRevenue,
  findStockLosses,
  type PnlPeriod,
} from './pnl.repository.js';

/** Who reads the report: their branch, and whether they may see lot costs (costs.view). */
export interface PnlReader {
  branch: { id: string; code: string; nameEn: string; nameAm: string };
  permissions: readonly PermissionCode[];
}

const periodOf = (reader: PnlReader, query: { from: string; to: string; scope: 'branch' | 'all' }): PnlPeriod => ({
  from: query.from,
  to: query.to,
  branchId: query.scope === 'branch' ? reader.branch.id : null,
});

const seesCosts = (reader: PnlReader) => reader.permissions.includes('costs.view');

/**
 * Use case: the management P&L of a period (#130, FR-FIN-6), for the signed-in branch or every branch, read from
 * the sales, returns, stock ledger, expenses and supplier invoices of its business dates; nothing is stored. Without
 * costs.view the lines from lot costs are left out.
 */
export async function getProfitAndLoss(
  db: Queryable,
  reader: PnlReader,
  query: ProfitAndLossQuery,
): Promise<ProfitAndLoss> {
  const period = periodOf(reader, query);
  const costs = seesCosts(reader);
  const revenue = await findRevenue(db, period);
  const costOfSales = costs ? await findCostOfSales(db, period) : null;
  const stockLosses = costs ? await findStockLosses(db, period) : null;
  const expenses = await findExpenses(db, period);
  const purchaseVat = await findPurchaseVat(db, period);
  return {
    from: query.from,
    to: query.to,
    scope: query.scope,
    branch: query.scope === 'branch' ? reader.branch : null,
    ...profitAndLoss({ revenue, costOfSales, stockLosses, expenses, purchaseVat }),
  };
}

/** Use case: the documents behind one line of the P&L; a line from lot costs needs costs.view. */
export async function getProfitAndLossDocuments(
  db: Queryable,
  reader: PnlReader,
  query: ProfitAndLossDocumentsQuery,
): Promise<ProfitAndLossDocuments> {
  if (PNL_COST_LINES.includes(query.line) && !seesCosts(reader)) {
    throw new AppError('FORBIDDEN', 'You do not have permission to do this', { permission: 'costs.view' });
  }
  return findLineDocuments(db, periodOf(reader, query), {
    line: query.line,
    categoryId: query.line === 'expenses' ? (query.categoryId ?? null) : null,
    page: query.page,
    pageSize: query.pageSize,
  });
}
