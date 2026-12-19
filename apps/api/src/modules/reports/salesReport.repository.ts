import type { SalesGrouping } from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The sales a report covers: business dates, one branch or (branchId null) every branch, one seller or all. */
export interface SalesScope {
  from: string;
  to: string;
  branchId: string | null;
  sellerId: string | null;
}

const inBranch = (column: RawBuilder<unknown>, branchId: string | null) =>
  sql`(${branchId}::uuid IS NULL OR ${column} = ${branchId}::uuid)`;
const bySeller = (column: RawBuilder<unknown>, sellerId: string | null) =>
  sql`(${sellerId}::uuid IS NULL OR ${column} = ${sellerId}::uuid)`;
/** The row a sale line (alias s, l, p) or a return line (alias r, l, p) falls in. */
function keyOf(groupBy: SalesGrouping, doc: 'sale' | 'return'): RawBuilder<unknown> {
  const sale = doc === 'sale';
  switch (groupBy) {
    case 'day':
      return sale ? sql`s.business_date::text` : sql`r.business_date::text`;
    case 'shift':
      return sale ? sql`coalesce(s.shift_id::text, 'none')` : sql`coalesce(r.shift_id::text, 'none')`;
    case 'seller':
      return sale ? sql`s.created_by::text` : sql`r.created_by::text`;
    case 'product':
      return sql`l.product_id::text`;
    case 'category':
      return sql`coalesce(p.category_id::text, 'none')`;
  }
}

/**
 * One row per sale line and per return line of the period, with the report row it falls in: sales lines of sales
 * not voided, by the sale's date and seller; return lines by the return's date and the user who took it back.
 */
function facts(p: SalesScope, groupBy: SalesGrouping) {
  return sql`
    SELECT 'sale' AS type, s.id AS doc_id, ${keyOf(groupBy, 'sale')} AS key, l.line_total AS sales,
           l.discount + l.sale_discount AS discounts, 0::numeric AS returns, l.tax_amount AS vat
      FROM sale s JOIN sale_line l ON l.sale_id = s.id JOIN product p ON p.id = l.product_id
     WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
       AND ${bySeller(sql`s.created_by`, p.sellerId)}
       AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id)
    UNION ALL
    SELECT 'sale_return', r.id, ${keyOf(groupBy, 'return')}, 0, 0, rl.amount, -rl.tax_amount
      FROM sale_return r JOIN sale_return_line rl ON rl.sale_return_id = r.id
      JOIN sale_line l ON l.id = rl.sale_line_id JOIN product p ON p.id = l.product_id
     WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
       AND ${bySeller(sql`r.created_by`, p.sellerId)}`;
}

/** What names a row, by grouping (alias g for the grouped figures). */
function labelsOf(groupBy: SalesGrouping) {
  switch (groupBy) {
    case 'day':
      return {
        columns: sql`g.key AS label, NULL::text AS "labelAm", NULL::text AS detail`,
        joins: sql``,
        order: sql`g.key`,
      };
    case 'shift':
      return {
        columns: sql`coalesce(sh.number, '') AS label, NULL::text AS "labelAm", u.full_name AS detail`,
        joins: sql`LEFT JOIN shift sh ON sh.id::text = g.key LEFT JOIN app_user u ON u.id = sh.user_id`,
        order: sql`sh.opened_at NULLS LAST, g.key`,
      };
    case 'seller':
      return {
        columns: sql`coalesce(u.full_name, '') AS label, NULL::text AS "labelAm", u.username AS detail`,
        joins: sql`LEFT JOIN app_user u ON u.id::text = g.key`,
        order: sql`g.net DESC, label`,
      };
    case 'product':
      return {
        columns: sql`concat_ws(' ', p.brand_name, p.strength_text) AS label, NULL::text AS "labelAm",
                     p.internal_code AS detail`,
        joins: sql`LEFT JOIN product p ON p.id::text = g.key`,
        order: sql`g.net DESC, label`,
      };
    case 'category':
      return {
        columns: sql`coalesce(c.name_en, '') AS label, c.name_am AS "labelAm", c.code AS detail`,
        joins: sql`LEFT JOIN product_category c ON c.id::text = g.key`,
        order: sql`g.net DESC, label`,
      };
  }
}

export interface SalesFigures {
  sales: string;
  discounts: string;
  returns: string;
  netSales: string;
  vat: string;
  saleCount: number;
  returnCount: number;
}

const figureColumns = sql`
  sum(f.sales)::numeric(16, 2)::text AS sales, sum(f.discounts)::numeric(16, 2)::text AS discounts,
  sum(f.returns)::numeric(16, 2)::text AS returns, (sum(f.sales) - sum(f.returns))::numeric(16, 2)::text AS "netSales",
  sum(f.vat)::numeric(16, 2)::text AS vat,
  (count(DISTINCT f.doc_id) FILTER (WHERE f.type = 'sale'))::int AS "saleCount",
  (count(DISTINCT f.doc_id) FILTER (WHERE f.type = 'sale_return'))::int AS "returnCount"`;

export interface SalesRow extends SalesFigures {
  key: string;
  label: string;
  labelAm: string | null;
  detail: string | null;
}

/** The period's sales and returns, one row per day, shift, seller, product or category. */
export async function findSalesRows(db: Queryable, p: SalesScope, groupBy: SalesGrouping): Promise<SalesRow[]> {
  const names = labelsOf(groupBy);
  const { rows } = await sql<SalesRow>`
    WITH g AS (
      SELECT f.key, sum(f.sales) - sum(f.returns) AS net, ${figureColumns}
        FROM (${facts(p, groupBy)}) f GROUP BY f.key
    )
    SELECT g.key, ${names.columns}, g.sales, g.discounts, g.returns, g."netSales", g.vat, g."saleCount",
           g."returnCount"
      FROM g ${names.joins}
     ORDER BY ${names.order}
  `.execute(db);
  return rows;
}

/** The period's figures over every row: a sale in several rows counts once. */
export async function findSalesTotals(db: Queryable, p: SalesScope): Promise<SalesFigures & { rounding: string }> {
  const { rows } = await sql<SalesFigures & { rounding: string }>`
    SELECT ${figureColumns},
           ((SELECT coalesce(sum(s.rounding), 0) FROM sale s
              WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
                AND ${bySeller(sql`s.created_by`, p.sellerId)}
                AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id))
            - (SELECT coalesce(sum(r.rounding), 0) FROM sale_return r
              WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
                AND ${bySeller(sql`r.created_by`, p.sellerId)}))::numeric(16, 2)::text AS rounding
      FROM (${facts(p, 'day')}) f
  `.execute(db);
  const row = rows[0]!;
  const zero = '0.00';
  return {
    ...row,
    sales: row.sales ?? zero,
    discounts: row.discounts ?? zero,
    returns: row.returns ?? zero,
    netSales: row.netSales ?? zero,
    vat: row.vat ?? zero,
  };
}

/** Sales dated in the period that were voided: in no row, so counted apart. */
export async function findVoided(db: Queryable, p: SalesScope): Promise<{ count: number; amount: string }> {
  const { rows } = await sql<{ count: number; amount: string }>`
    SELECT count(*)::int AS count, coalesce(sum(s.total), 0)::numeric(16, 2)::text AS amount
      FROM sale s JOIN sale_void v ON v.sale_id = s.id
     WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
       AND ${bySeller(sql`s.created_by`, p.sellerId)}
  `.execute(db);
  return rows[0]!;
}

export interface MethodTakings {
  method: { id: string; code: string; nameEn: string; nameAm: string; kind: string };
  taken: string;
  voided: string;
  refunded: string;
  net: string;
}

/**
 * What each payment method took in the period, as the day close counts it: the payments of the period's sales, less
 * those of the voids dated in it (whenever the sale was) and the refunds of its returns.
 */
export async function findMethodTakings(db: Queryable, p: SalesScope): Promise<MethodTakings[]> {
  const { rows } = await sql<{
    id: string;
    code: string;
    nameEn: string;
    nameAm: string | null;
    kind: string;
    taken: string;
    voided: string;
    refunded: string;
    net: string;
  }>`
    SELECT m.id, m.code, m.name_en AS "nameEn", m.name_am AS "nameAm", m.kind,
           sum(x.taken)::numeric(16, 2)::text AS taken, sum(x.voided)::numeric(16, 2)::text AS voided,
           sum(x.refunded)::numeric(16, 2)::text AS refunded,
           sum(x.taken - x.voided - x.refunded)::numeric(16, 2)::text AS net
      FROM (
        SELECT pay.payment_method_id AS method_id, pay.amount AS taken, 0::numeric AS voided, 0::numeric AS refunded
          FROM sale_payment pay JOIN sale s ON s.id = pay.sale_id
         WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
           AND ${bySeller(sql`s.created_by`, p.sellerId)}
        UNION ALL
        SELECT pay.payment_method_id, 0, pay.amount, 0
          FROM sale_void v JOIN sale s ON s.id = v.sale_id JOIN sale_payment pay ON pay.sale_id = v.sale_id
         WHERE v.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`v.branch_id`, p.branchId)}
           AND ${bySeller(sql`s.created_by`, p.sellerId)}
        UNION ALL
        SELECT r.refund_method_id, 0, 0, r.total
          FROM sale_return r
         WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
           AND ${bySeller(sql`r.created_by`, p.sellerId)}
      ) x
      JOIN payment_method m ON m.id = x.method_id
     GROUP BY m.id
     ORDER BY m.sort_order, m.code
  `.execute(db);
  return rows.map(({ taken, voided, refunded, net, ...m }) => ({
    method: { ...m, nameAm: m.nameAm ?? m.nameEn },
    taken,
    voided,
    refunded,
    net,
  }));
}

/** What credit customers paid back in the period (#128), voided payments left out. */
export async function findCustomerPayments(db: Queryable, p: SalesScope): Promise<string> {
  const { rows } = await sql<{ amount: string }>`
    SELECT coalesce(sum(c.amount), 0)::numeric(16, 2)::text AS amount FROM customer_payment c
     WHERE c.status <> 'voided' AND c.payment_date BETWEEN ${p.from} AND ${p.to}
       AND ${inBranch(sql`c.branch_id`, p.branchId)} AND ${bySeller(sql`c.created_by`, p.sellerId)}
  `.execute(db);
  return rows[0]!.amount;
}

export interface SalesDocument {
  type: 'sale' | 'sale_return';
  id: string;
  number: string;
  businessDate: string;
  branchCode: string;
  seller: string;
  amount: string;
}

/** A page of the sales and returns behind one row, the oldest first, with how many and what they add up to. */
export async function findRowDocuments(
  db: Queryable,
  p: SalesScope,
  query: { groupBy: SalesGrouping; key: string; page: number; pageSize: number },
): Promise<{ documents: SalesDocument[]; total: number; sum: string }> {
  const docs = sql`
    SELECT f.type, f.doc_id AS id, sum(f.sales - f.returns) AS amount
      FROM (${facts(p, query.groupBy)}) f WHERE f.key = ${query.key} GROUP BY f.type, f.doc_id`;
  const page = await sql<SalesDocument>`
    SELECT d.type, d.id, coalesce(s.number, r.number) AS number,
           to_json(coalesce(s.business_date, r.business_date))#>>'{}' AS "businessDate", b.code AS "branchCode",
           u.full_name AS seller, d.amount::numeric(16, 2)::text AS amount
      FROM (${docs}) d
      LEFT JOIN sale s ON d.type = 'sale' AND s.id = d.id
      LEFT JOIN sale_return r ON d.type = 'sale_return' AND r.id = d.id
      JOIN branch b ON b.id = coalesce(s.branch_id, r.branch_id)
      JOIN app_user u ON u.id = coalesce(s.created_by, r.created_by)
     ORDER BY coalesce(s.business_date, r.business_date), coalesce(s.number, r.number), d.type
     LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
  `.execute(db);
  const totals = await sql<{ total: number; sum: string }>`
    SELECT count(*)::int AS total, coalesce(sum(d.amount), 0)::numeric(16, 2)::text AS sum FROM (${docs}) d
  `.execute(db);
  return { documents: page.rows, ...totals.rows[0]! };
}
