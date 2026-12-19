import type {
  PermissionCode,
  SalesReport,
  SalesReportDocuments,
  SalesReportDocumentsQuery,
  SalesReportQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { netSalesOf, salesReach } from './salesReport.policy.js';
import {
  findCustomerPayments,
  findMethodTakings,
  findRowDocuments,
  findSalesRows,
  findSalesTotals,
  findVoided,
  type SalesScope,
} from './salesReport.repository.js';

/** Who reads the report: their account, branch and permissions. */
export interface SalesReader {
  userId: string;
  branch: { id: string; code: string; nameEn: string; nameAm: string };
  permissions: readonly PermissionCode[];
}

function scopeOf(reader: SalesReader, query: { from: string; to: string; scope: 'branch' | 'all' }) {
  const reach = salesReach(reader, query.scope);
  const scope: SalesScope = {
    from: query.from,
    to: query.to,
    branchId: reach.scope === 'branch' ? reader.branch.id : null,
    sellerId: reach.sellerId,
  };
  return { reach, scope };
}

/**
 * Use case: the sales report of a period (#135, FR-RPT-1), grouped by day, shift, seller, product or category, with
 * the takings by payment method; read from the sales, returns and voids, nothing stored.
 */
export async function getSalesReport(
  db: Queryable,
  reader: SalesReader,
  query: SalesReportQuery,
): Promise<SalesReport> {
  const { reach, scope } = scopeOf(reader, query);
  const rows = await findSalesRows(db, scope, query.groupBy);
  const totals = await findSalesTotals(db, scope);
  const voided = await findVoided(db, scope);
  const methods = await findMethodTakings(db, scope);
  const customerPayments = await findCustomerPayments(db, scope);
  return {
    from: query.from,
    to: query.to,
    scope: reach.scope,
    groupBy: query.groupBy,
    branch: reach.scope === 'branch' ? reader.branch : null,
    ownSalesOnly: reach.ownSalesOnly,
    rows,
    totals: { ...totals, netSales: netSalesOf(totals) },
    voided,
    methods,
    customerPayments,
  };
}

/** Use case: the sales and returns behind one row of the report, within what the reader may see. */
export async function getSalesReportDocuments(
  db: Queryable,
  reader: SalesReader,
  query: SalesReportDocumentsQuery,
): Promise<SalesReportDocuments> {
  const { scope } = scopeOf(reader, query);
  return findRowDocuments(db, scope, query);
}
