import type { ProfitGrouping } from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The business dates a report covers, for one branch or (branchId null) every branch. */
export interface ProfitScope {
  from: string;
  to: string;
  branchId: string | null;
}

const inBranch = (column: RawBuilder<unknown>, branchId: string | null) =>
  sql`(${branchId}::uuid IS NULL OR ${column} = ${branchId}::uuid)`;

/** The row a fact falls in, from its product, the product's category and its business date. */
function keyOf(
  groupBy: ProfitGrouping,
  product: RawBuilder<unknown>,
  category: RawBuilder<unknown>,
  date: RawBuilder<unknown>,
) {
  switch (groupBy) {
    case 'product':
      return sql`${product}::text`;
    case 'category':
      return sql`coalesce(${category}::text, 'none')`;
    case 'day':
      return sql`${date}::text`;
  }
}

/**
 * What each document added to a row, as the P&L reads it (#130): revenue before VAT from the lines of the sales (voided
 * ones left out) and returns; cost from the stock ledger's sale and return movements at each lot's cost, a voided
 * sale's left out with its void's.
 */
function facts(p: ProfitScope, groupBy: ProfitGrouping) {
  return sql`
    SELECT 'sale' AS type, s.id AS doc_id,
           ${keyOf(groupBy, sql`l.product_id`, sql`p.category_id`, sql`s.business_date`)} AS key,
           l.line_total - l.tax_amount AS revenue, 0::numeric AS cost
      FROM sale s JOIN sale_line l ON l.sale_id = s.id JOIN product p ON p.id = l.product_id
     WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
       AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id)
    UNION ALL
    SELECT 'sale_return', r.id, ${keyOf(groupBy, sql`l.product_id`, sql`p.category_id`, sql`r.business_date`)},
           -(rl.amount - rl.tax_amount), 0
      FROM sale_return r JOIN sale_return_line rl ON rl.sale_return_id = r.id
      JOIN sale_line l ON l.id = rl.sale_line_id JOIN product p ON p.id = l.product_id
     WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
    UNION ALL
    SELECT CASE m.movement_type WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, m.doc_id,
           ${keyOf(groupBy, sql`b.product_id`, sql`p.category_id`, sql`m.business_date`)},
           0, -(m.qty_delta * m.unit_cost)
      FROM stock_movement m JOIN lot lt ON lt.id = m.lot_id JOIN batch b ON b.id = lt.batch_id
      JOIN product p ON p.id = b.product_id
     WHERE m.movement_type IN ('sale', 'sale_return')
       AND m.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`m.branch_id`, p.branchId)}
       AND NOT (m.movement_type = 'sale' AND EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = m.doc_id))`;
}

function labelsOf(groupBy: ProfitGrouping) {
  switch (groupBy) {
    case 'product':
      return {
        columns: sql`concat_ws(' ', pr.brand_name, pr.strength_text) AS label, NULL::text AS "labelAm",
                     pr.internal_code AS detail`,
        joins: sql`LEFT JOIN product pr ON pr.id::text = g.key`,
      };
    case 'category':
      return {
        columns: sql`coalesce(c.name_en, '') AS label, c.name_am AS "labelAm", c.code AS detail`,
        joins: sql`LEFT JOIN product_category c ON c.id::text = g.key`,
      };
    case 'day':
      return { columns: sql`g.key AS label, NULL::text AS "labelAm", NULL::text AS detail`, joins: sql`` };
  }
}

export interface ProfitFigures {
  netSales: string;
  costOfSales: string;
  grossProfit: string;
}

const figureColumns = sql`
  coalesce(sum(f.revenue), 0)::numeric(16, 2)::text AS "netSales",
  coalesce(sum(f.cost), 0)::numeric(16, 2)::text AS "costOfSales",
  (coalesce(sum(f.revenue), 0) - coalesce(sum(f.cost), 0))::numeric(16, 2)::text AS "grossProfit"`;

export interface ProfitRow extends ProfitFigures {
  key: string;
  label: string;
  labelAm: string | null;
  detail: string | null;
}

/** The period's revenue and lot cost by product, category or day, the lowest gross profit first. */
export async function findProfitRows(db: Queryable, p: ProfitScope, groupBy: ProfitGrouping): Promise<ProfitRow[]> {
  const names = labelsOf(groupBy);
  const { rows } = await sql<ProfitRow>`
    WITH g AS (
      SELECT f.key, sum(f.revenue) - sum(f.cost) AS gross, ${figureColumns}
        FROM (${facts(p, groupBy)}) f GROUP BY f.key
    )
    SELECT g.key, ${names.columns}, g."netSales", g."costOfSales", g."grossProfit"
      FROM g ${names.joins}
     ORDER BY g.gross, label, g.key
  `.execute(db);
  return rows;
}

/** The period's revenue and lot cost over every row, and the cash rounding that is in none. */
export async function findProfitTotals(db: Queryable, p: ProfitScope): Promise<ProfitFigures & { rounding: string }> {
  const { rows } = await sql<ProfitFigures & { rounding: string }>`
    SELECT ${figureColumns},
           ((SELECT coalesce(sum(s.rounding), 0) FROM sale s
              WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
                AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id))
            - (SELECT coalesce(sum(r.rounding), 0) FROM sale_return r
              WHERE r.business_date BETWEEN ${p.from} AND ${p.to}
                AND ${inBranch(sql`r.branch_id`, p.branchId)}))::numeric(16, 2)::text AS rounding
      FROM (${facts(p, 'day')}) f
  `.execute(db);
  return rows[0]!;
}

export interface ProfitDocument extends ProfitFigures {
  type: 'sale' | 'sale_return';
  id: string;
  number: string;
  businessDate: string;
  branchCode: string;
}

/** A page of the sales and returns behind one row, the oldest first, with how many and what they add up to. */
export async function findProfitDocuments(
  db: Queryable,
  p: ProfitScope,
  query: { groupBy: ProfitGrouping; key: string; page: number; pageSize: number },
): Promise<{ documents: ProfitDocument[]; total: number } & ProfitFigures> {
  const docs = sql`
    SELECT f.type, f.doc_id AS id, sum(f.revenue) AS revenue, sum(f.cost) AS cost
      FROM (${facts(p, query.groupBy)}) f WHERE f.key = ${query.key} GROUP BY f.type, f.doc_id`;
  const page = await sql<ProfitDocument>`
    SELECT d.type, d.id, coalesce(s.number, r.number) AS number,
           to_json(coalesce(s.business_date, r.business_date))#>>'{}' AS "businessDate", b.code AS "branchCode",
           d.revenue::numeric(16, 2)::text AS "netSales", d.cost::numeric(16, 2)::text AS "costOfSales",
           (d.revenue - d.cost)::numeric(16, 2)::text AS "grossProfit"
      FROM (${docs}) d
      LEFT JOIN sale s ON d.type = 'sale' AND s.id = d.id
      LEFT JOIN sale_return r ON d.type = 'sale_return' AND r.id = d.id
      JOIN branch b ON b.id = coalesce(s.branch_id, r.branch_id)
     ORDER BY coalesce(s.business_date, r.business_date), coalesce(s.number, r.number), d.type
     LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
  `.execute(db);
  const totals = await sql<{ total: number } & ProfitFigures>`
    SELECT count(*)::int AS total, coalesce(sum(d.revenue), 0)::numeric(16, 2)::text AS "netSales",
           coalesce(sum(d.cost), 0)::numeric(16, 2)::text AS "costOfSales",
           coalesce(sum(d.revenue - d.cost), 0)::numeric(16, 2)::text AS "grossProfit"
      FROM (${docs}) d
  `.execute(db);
  return { documents: page.rows, ...totals.rows[0]! };
}
