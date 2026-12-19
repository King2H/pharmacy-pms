import type { PurchaseSummaryQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** One supplier's or product's purchases and returns in the period, money unrounded. */
export interface PurchaseSummaryRow {
  id: string;
  code: string;
  name: string;
  receipts: number;
  paidBaseUnits: number;
  bonusBaseUnits: number;
  paidTotal: string;
  returns: number;
  returnedBaseUnits: number;
  returnedValue: string;
}

/**
 * The branch's posted receipt lines and supplier return lines in the period (posting date, return date), each with the
 * supplier or product it is grouped by. Read from the documents whose posting wrote the ledger (ADR-0016); with
 * `grouped` false, everything in one row, so a receipt in several rows counts once in the totals.
 */
function summaryQuery(branchId: string, query: PurchaseSummaryQuery, grouped: boolean) {
  const bySupplier = query.by === 'supplier';
  const receiptKey = bySupplier ? sql`r.supplier_id` : sql`u.product_id`;
  const returnKey = bySupplier ? sql`sr.supplier_id` : sql`b.product_id`;
  // The totals' one row has a fixed key, so the two sides still join on equality (FULL JOIN needs it).
  const key = grouped ? sql`key_id` : sql`'00000000-0000-0000-0000-000000000000'::uuid`;
  return sql<Omit<PurchaseSummaryRow, 'id' | 'code' | 'name'> & { keyId: string }>`
    WITH bought AS (
      SELECT ${receiptKey} AS key_id, r.id AS receipt_id, l.paid_qty * u.factor AS paid_base, l.bonus_qty * u.factor AS bonus_base,
             l.line_total
        FROM goods_receipt_line l
        JOIN goods_receipt r ON r.id = l.goods_receipt_id
        JOIN product_unit u ON u.id = l.product_unit_id
       WHERE r.branch_id = ${branchId} AND r.status = 'posted'
         AND r.posted_date BETWEEN ${query.from}::date AND ${query.to}::date
    ), returned AS (
      SELECT ${returnKey} AS key_id, sr.id AS return_id, rl.quantity, rl.quantity * rl.unit_cost AS value
        FROM supplier_return_line rl
        JOIN supplier_return sr ON sr.id = rl.supplier_return_id
        JOIN lot ON lot.id = rl.lot_id
        JOIN batch b ON b.id = lot.batch_id
       WHERE sr.branch_id = ${branchId} AND sr.business_date BETWEEN ${query.from}::date AND ${query.to}::date
    ), bought_by AS (
      SELECT ${key} AS key_id, count(DISTINCT receipt_id)::int AS receipts, coalesce(sum(paid_base), 0)::int AS paid_base,
             coalesce(sum(bonus_base), 0)::int AS bonus_base, coalesce(sum(line_total), 0) AS paid_total
        FROM bought GROUP BY 1
    ), returned_by AS (
      SELECT ${key} AS key_id, count(DISTINCT return_id)::int AS returns, coalesce(sum(quantity), 0)::int AS returned_base,
             coalesce(sum(value), 0) AS returned_value
        FROM returned GROUP BY 1
    )
    SELECT coalesce(p.key_id, r.key_id) AS "keyId",
           coalesce(p.receipts, 0) AS receipts, coalesce(p.paid_base, 0) AS "paidBaseUnits",
           coalesce(p.bonus_base, 0) AS "bonusBaseUnits", coalesce(p.paid_total, 0)::text AS "paidTotal",
           coalesce(r.returns, 0) AS returns, coalesce(r.returned_base, 0) AS "returnedBaseUnits",
           coalesce(r.returned_value, 0)::text AS "returnedValue"
      FROM bought_by p FULL JOIN returned_by r ON r.key_id = p.key_id`;
}

/** Each supplier's or product's purchases and returns in the period at the branch, named. */
export async function findPurchaseSummaryRows(
  db: Queryable,
  branchId: string,
  query: PurchaseSummaryQuery,
): Promise<PurchaseSummaryRow[]> {
  const names =
    query.by === 'supplier'
      ? sql`SELECT id, code, name FROM supplier`
      : sql`SELECT id, internal_code AS code, brand_name AS name FROM product`;
  const { rows } = await sql<PurchaseSummaryRow>`
    SELECT n.id, n.code, n.name, s.receipts, s."paidBaseUnits", s."bonusBaseUnits", s."paidTotal", s.returns,
           s."returnedBaseUnits", s."returnedValue"
      FROM (${summaryQuery(branchId, query, true)}) s
      JOIN (${names}) n ON n.id = s."keyId"`.execute(db);
  return rows;
}

/** The period's figures at the branch in one row: a receipt or return in several rows counts once. */
export async function findPurchaseSummaryTotals(
  db: Queryable,
  branchId: string,
  query: PurchaseSummaryQuery,
): Promise<Omit<PurchaseSummaryRow, 'id' | 'code' | 'name'>> {
  const { rows } = await summaryQuery(branchId, query, false).execute(db);
  const [found] = rows;
  return found
    ? {
        receipts: found.receipts,
        paidBaseUnits: found.paidBaseUnits,
        bonusBaseUnits: found.bonusBaseUnits,
        paidTotal: found.paidTotal,
        returns: found.returns,
        returnedBaseUnits: found.returnedBaseUnits,
        returnedValue: found.returnedValue,
      }
    : {
        receipts: 0,
        paidBaseUnits: 0,
        bonusBaseUnits: 0,
        paidTotal: '0',
        returns: 0,
        returnedBaseUnits: 0,
        returnedValue: '0',
      };
}
