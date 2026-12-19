import type {
  Profitability,
  ProfitabilityDocuments,
  ProfitabilityDocumentsQuery,
  ProfitabilityQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { marginPercent, profitTotals } from './profitability.policy.js';
import { findProfitDocuments, findProfitRows, findProfitTotals, type ProfitScope } from './profitability.repository.js';

/** Who reads the report: their branch. */
export interface ProfitReader {
  branch: { id: string; code: string; nameEn: string; nameAm: string };
}

const scopeOf = (reader: ProfitReader, query: { from: string; to: string; scope: 'branch' | 'all' }): ProfitScope => ({
  from: query.from,
  to: query.to,
  branchId: query.scope === 'branch' ? reader.branch.id : null,
});

/**
 * Use case: gross margin by product, category or day (#136, FR-RPT-6), at each lot's own cost (G12), read from the
 * sales, returns and stock ledger as the P&L reads them; nothing stored.
 */
export async function getProfitability(
  db: Queryable,
  reader: ProfitReader,
  query: ProfitabilityQuery,
): Promise<Profitability> {
  const scope = scopeOf(reader, query);
  const rows = await findProfitRows(db, scope, query.groupBy);
  const totals = await findProfitTotals(db, scope);
  return {
    from: query.from,
    to: query.to,
    scope: query.scope,
    groupBy: query.groupBy,
    branch: query.scope === 'branch' ? reader.branch : null,
    rows: rows.map((row) => ({ ...row, marginPercent: marginPercent(row.netSales, row.grossProfit) })),
    totals: profitTotals(totals),
  };
}

/** Use case: the sales and returns behind one row, with what each earned and cost. */
export async function getProfitabilityDocuments(
  db: Queryable,
  reader: ProfitReader,
  query: ProfitabilityDocumentsQuery,
): Promise<ProfitabilityDocuments> {
  return findProfitDocuments(db, scopeOf(reader, query), query);
}
