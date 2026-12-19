import type { ExceptionDocuments, ExceptionDocumentsQuery, ExceptionsReport, ExceptionsReportQuery } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { readSetting } from '../settings/index.js';
import { exceptionsByUser } from './exceptions.policy.js';
import {
  findExceptionDocuments,
  findExceptionFigures,
  findUserSales,
  type ExceptionScope,
} from './exceptions.repository.js';

/** Who reads the report: their branch. */
export interface ExceptionsReader {
  branch: { id: string; code: string; nameEn: string; nameAm: string };
}

const scopeOf = (
  reader: ExceptionsReader,
  query: { from: string; to: string; scope: 'branch' | 'all' },
): ExceptionScope => ({
  from: query.from,
  to: query.to,
  branchId: query.scope === 'branch' ? reader.branch.id : null,
});

/**
 * Use case: the exceptions of a period by user (#138, FR-RPT-8): cash variances, voids, returns, discounts and the
 * overrides and approvals behind them, read from the documents and the audit log; a user whose voids or discounts
 * are above the set share of their sales is flagged.
 */
export async function getExceptionsReport(
  db: Queryable,
  reader: ExceptionsReader,
  query: ExceptionsReportQuery,
): Promise<ExceptionsReport> {
  const scope = scopeOf(reader, query);
  const figures = await findExceptionFigures(db, scope);
  const sales = await findUserSales(db, scope, [...new Set(figures.map((f) => f.userId))]);
  const [voidShare, discountShare] = await Promise.all([
    readSetting(db, 'reports.void_share_flag_percent', reader.branch.id),
    readSetting(db, 'reports.discount_share_flag_percent', reader.branch.id),
  ]);
  return {
    from: query.from,
    to: query.to,
    scope: query.scope,
    branch: scope.branchId === null ? null : reader.branch,
    voidShareLimit: voidShare,
    discountShareLimit: discountShare,
    ...exceptionsByUser(figures, sales, { voidShare, discountShare }),
  };
}

/** Use case: the documents behind one user's figure. */
export async function getExceptionDocuments(
  db: Queryable,
  reader: ExceptionsReader,
  query: ExceptionDocumentsQuery,
): Promise<ExceptionDocuments> {
  return findExceptionDocuments(db, scopeOf(reader, query), query);
}
