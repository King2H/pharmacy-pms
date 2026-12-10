import type { PurchaseHistoryLine, PurchaseHistoryQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** A posted receipt line as bought; the cost per base unit is worked out by the policy. */
export type PurchaseRow = Omit<PurchaseHistoryLine, 'baseUnitCost'> & {
  /** Whether the bonus was kept as its own lot at no cost (it did not dilute the paid cost). */
  bonusKeptApart: boolean;
};

function postedLines(db: Queryable, branchId: string) {
  return db
    .selectFrom('goods_receipt_line as l')
    .innerJoin('goods_receipt as r', 'r.id', 'l.goods_receipt_id')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .where('r.branch_id', '=', branchId)
    .where('r.status', '=', 'posted');
}

function purchaseRows(db: Queryable, branchId: string) {
  return postedLines(db, branchId)
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .innerJoin('supplier as s', 's.id', 'r.supplier_id')
    .select([
      'r.id as receiptId',
      'r.number as receiptNumber',
      sql<string>`r.posted_date::text`.as('postedDate'),
      sql<PurchaseRow['supplier']>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      sql<PurchaseRow['product']>`jsonb_build_object('id', p.id, 'internalCode', p.internal_code,
        'brandName', p.brand_name)`.as('product'),
      sql<PurchaseRow['unit']>`jsonb_build_object('id', u.id, 'nameEn', u.name_en, 'nameAm', u.name_am,
        'factor', u.factor)`.as('unit'),
      'l.batch_no as batchNo',
      sql<string>`l.expiry_date::text`.as('expiryDate'),
      'l.paid_qty as paidQty',
      'l.bonus_qty as bonusQty',
      sql<string>`l.unit_cost::text`.as('unitCost'),
      sql<string>`l.line_total::text`.as('lineTotal'),
      sql<boolean>`l.bonus_lot_id IS NOT NULL`.as('bonusKeptApart'),
    ])
    .orderBy('r.posted_at', 'desc')
    .orderBy('r.number', 'desc')
    .orderBy('l.line_no');
}

function matching(query: PurchaseHistoryQuery) {
  const parts = [sql`true`];
  if (query.productId) parts.push(sql`u.product_id = ${query.productId}`);
  if (query.supplierId) parts.push(sql`r.supplier_id = ${query.supplierId}`);
  if (query.from) parts.push(sql`r.posted_date >= ${query.from}::date`);
  if (query.to) parts.push(sql`r.posted_date <= ${query.to}::date`);
  return sql<boolean>`${sql.join(parts, sql` AND `)}`;
}

/** The branch's posted receipt lines that match, newest first, a page of them, with the count and total of all. */
export async function findPurchaseLines(
  db: Queryable,
  branchId: string,
  query: PurchaseHistoryQuery,
): Promise<{ rows: PurchaseRow[]; total: number; paidTotal: string }> {
  const summary = await postedLines(db, branchId)
    .where(matching(query))
    .select([
      sql<number>`count(*)::int`.as('total'),
      sql<string>`coalesce(sum(l.line_total), 0)::numeric(16, 2)::text`.as('paidTotal'),
    ])
    .executeTakeFirstOrThrow();
  const rows = await purchaseRows(db, branchId)
    .where(matching(query))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .execute();
  return { rows, total: summary.total, paidTotal: summary.paidTotal };
}

/** The product's latest paid purchases at the branch (bonus-only lines carry no cost), newest first. */
export async function findPaidPurchases(
  db: Queryable,
  branchId: string,
  productId: string,
  limit: number,
): Promise<PurchaseRow[]> {
  return purchaseRows(db, branchId)
    .where('u.product_id', '=', productId)
    .where('l.paid_qty', '>', 0)
    .limit(limit)
    .execute();
}
