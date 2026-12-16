import type { PnlDocumentType, PnlLine, StockLossLine } from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** A period of business dates, for one branch or (branchId null) every branch. */
export interface PnlPeriod {
  from: string;
  to: string;
  branchId: string | null;
}

const inBranch = (column: RawBuilder<unknown>, branchId: string | null) =>
  sql`(${branchId}::uuid IS NULL OR ${column} = ${branchId}::uuid)`;

/** The regime in force on a day, from the dated regimes (#129); before any, turnover tax, as the tax module reads. */
const regimeOn = (day: RawBuilder<unknown>) =>
  sql`coalesce((SELECT t.regime FROM tax_regime t WHERE t.effective_from <= ${day}
                ORDER BY t.effective_from DESC LIMIT 1), 'turnover_tax')`;

const notVoided = sql`NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id)`;

export interface RevenueFigures {
  sales: string;
  salesVat: string;
  discounts: string;
  salesRounding: string;
  returns: string;
  returnsVat: string;
  returnsRounding: string;
}

/** What the period's sales (voided ones left out) and returns came to, from their own lines. */
export async function findRevenue(db: Queryable, p: PnlPeriod): Promise<RevenueFigures> {
  const { rows } = await sql<RevenueFigures>`
    WITH sold AS (
      SELECT coalesce(sum(l.line_total), 0) AS sales, coalesce(sum(l.tax_amount), 0) AS vat,
             coalesce(sum(l.discount + l.sale_discount), 0) AS discounts
        FROM sale s JOIN sale_line l ON l.sale_id = s.id
       WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)} AND ${notVoided}
    ), sale_rounding AS (
      SELECT coalesce(sum(s.rounding), 0) AS rounding FROM sale s
       WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)} AND ${notVoided}
    ), returned AS (
      SELECT coalesce(sum(l.amount), 0) AS returns, coalesce(sum(l.tax_amount), 0) AS vat
        FROM sale_return r JOIN sale_return_line l ON l.sale_return_id = r.id
       WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
    ), return_rounding AS (
      SELECT coalesce(sum(r.rounding), 0) AS rounding FROM sale_return r
       WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
    )
    SELECT sold.sales::numeric(16, 2)::text AS sales, sold.vat::numeric(16, 2)::text AS "salesVat",
           sold.discounts::numeric(16, 2)::text AS discounts,
           sale_rounding.rounding::numeric(16, 2)::text AS "salesRounding",
           returned.returns::numeric(16, 2)::text AS returns, returned.vat::numeric(16, 2)::text AS "returnsVat",
           return_rounding.rounding::numeric(16, 2)::text AS "returnsRounding"
      FROM sold, sale_rounding, returned, return_rounding
  `.execute(db);
  return rows[0]!;
}

/**
 * The movements that cost what was sold: the sales' (a voided sale's, and its void's, left out, as the sale is) and
 * the returns', which take back the lot cost of what came back.
 */
const costOfSalesMovements = (p: PnlPeriod) => sql`
  SELECT m.* FROM stock_movement m
   WHERE m.movement_type IN ('sale', 'sale_return')
     AND m.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`m.branch_id`, p.branchId)}
     AND NOT (m.movement_type = 'sale' AND EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = m.doc_id))`;

/** Lot cost of what was sold, less what returns took back. */
export async function findCostOfSales(db: Queryable, p: PnlPeriod): Promise<string> {
  const { rows } = await sql<{ cost: string }>`
    SELECT coalesce(-sum(m.qty_delta * m.unit_cost), 0)::numeric(16, 2)::text AS cost
      FROM (${costOfSalesMovements(p)}) m
  `.execute(db);
  return rows[0]!.cost;
}

/** Each stock movement that is a loss or a gain, with the P&L line it belongs to. */
const stockLossMovements = (p: PnlPeriod) => sql`
  SELECT m.*,
         CASE m.movement_type
           WHEN 'adjustment' THEN a.reason
           WHEN 'count' THEN 'count'
           ELSE CASE WHEN b.expiry_date < m.business_date THEN 'expired_disposed' ELSE 'other_disposed' END
         END AS line
    FROM stock_movement m
    JOIN lot l ON l.id = m.lot_id
    JOIN batch b ON b.id = l.batch_id
    LEFT JOIN stock_adjustment a ON m.movement_type = 'adjustment' AND a.id = m.doc_id
   WHERE m.movement_type IN ('adjustment', 'count', 'disposal')
     AND m.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`m.branch_id`, p.branchId)}`;

/** Stock lost (positive) or found (negative) at lot cost, by line. */
export async function findStockLosses(db: Queryable, p: PnlPeriod): Promise<{ line: StockLossLine; amount: string }[]> {
  const { rows } = await sql<{ line: StockLossLine; amount: string }>`
    SELECT m.line, (-sum(m.qty_delta * m.unit_cost))::numeric(16, 2)::text AS amount
      FROM (${stockLossMovements(p)}) m GROUP BY m.line
  `.execute(db);
  return rows;
}

/** What an expense costs the pharmacy: under VAT, the VAT on the payee's invoice is recovered, so it is left out. */
const expenseCost = sql`e.amount - CASE WHEN ${regimeOn(sql`e.expense_date`)} = 'vat' THEN e.vat_amount ELSE 0 END`;

export interface ExpenseLine {
  category: { id: string; code: string; nameEn: string; nameAm: string };
  amount: string;
}

/** The period's expenses (voided ones left out) by category. */
export async function findExpenses(db: Queryable, p: PnlPeriod): Promise<ExpenseLine[]> {
  const { rows } = await sql<{ id: string; code: string; nameEn: string; nameAm: string | null; amount: string }>`
    SELECT c.id, c.code, c.name_en AS "nameEn", c.name_am AS "nameAm",
           sum(${expenseCost})::numeric(16, 2)::text AS amount
      FROM expense e JOIN expense_category c ON c.id = e.category_id
     WHERE e.status <> 'voided' AND e.expense_date BETWEEN ${p.from} AND ${p.to}
       AND ${inBranch(sql`e.branch_id`, p.branchId)}
     GROUP BY c.id ORDER BY c.name_en, c.id
  `.execute(db);
  return rows.map(({ amount, ...category }) => ({
    category: { ...category, nameAm: category.nameAm ?? category.nameEn },
    amount,
  }));
}

/** Supplier invoices and credit notes (voided ones left out) dated on days not under VAT, with their VAT. */
const purchaseVatDocuments = (p: PnlPeriod) => sql`
  SELECT 'supplier_invoice' AS type, i.id, i.invoice_no AS number, i.invoice_date AS business_date, i.branch_id,
         i.tax_amount AS amount
    FROM supplier_invoice i
   WHERE i.invoice_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`i.branch_id`, p.branchId)}
     AND i.tax_amount <> 0 AND ${regimeOn(sql`i.invoice_date`)} <> 'vat'
  UNION ALL
  SELECT 'supplier_credit_note', n.id, n.number, n.note_date, n.branch_id, -n.tax_amount
    FROM supplier_credit_note n
   WHERE n.note_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`n.branch_id`, p.branchId)}
     AND n.status <> 'voided' AND n.tax_amount <> 0 AND ${regimeOn(sql`n.note_date`)} <> 'vat'`;

/** VAT paid on purchases that is not recovered, as the pharmacy was not under VAT when it was invoiced. */
export async function findPurchaseVat(db: Queryable, p: PnlPeriod): Promise<string> {
  const { rows } = await sql<{ amount: string }>`
    SELECT coalesce(sum(d.amount), 0)::numeric(16, 2)::text AS amount FROM (${purchaseVatDocuments(p)}) d
  `.execute(db);
  return rows[0]!.amount;
}

/** The documents behind one line, each with what it adds to it: one row per document. */
function lineDocuments(p: PnlPeriod, line: PnlLine, categoryId: string | null) {
  switch (line) {
    case 'sales':
      return sql`
        SELECT 'sale' AS type, s.id, s.number, s.business_date, s.branch_id, sum(l.line_total) AS amount
          FROM sale s JOIN sale_line l ON l.sale_id = s.id
         WHERE s.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`s.branch_id`, p.branchId)}
           AND ${notVoided}
         GROUP BY s.id`;
    case 'returns':
      return sql`
        SELECT 'sale_return' AS type, r.id, r.number, r.business_date, r.branch_id, sum(l.amount) AS amount
          FROM sale_return r JOIN sale_return_line l ON l.sale_return_id = r.id
         WHERE r.business_date BETWEEN ${p.from} AND ${p.to} AND ${inBranch(sql`r.branch_id`, p.branchId)}
         GROUP BY r.id`;
    case 'cost_of_sales':
      return sql`
        SELECT CASE m.movement_type WHEN 'sale' THEN 'sale' ELSE 'sale_return' END AS type, m.doc_id AS id,
               coalesce(s.number, r.number) AS number, m.business_date, m.branch_id,
               -sum(m.qty_delta * m.unit_cost) AS amount
          FROM (${costOfSalesMovements(p)}) m
          LEFT JOIN sale s ON m.movement_type = 'sale' AND s.id = m.doc_id
          LEFT JOIN sale_return r ON m.movement_type = 'sale_return' AND r.id = m.doc_id
         GROUP BY m.movement_type, m.doc_id, s.number, r.number, m.business_date, m.branch_id`;
    case 'expenses':
      return sql`
        SELECT 'expense' AS type, e.id, e.number, e.expense_date AS business_date, e.branch_id, ${expenseCost} AS amount
          FROM expense e
         WHERE e.status <> 'voided' AND e.expense_date BETWEEN ${p.from} AND ${p.to}
           AND ${inBranch(sql`e.branch_id`, p.branchId)}
           AND (${categoryId}::uuid IS NULL OR e.category_id = ${categoryId}::uuid)`;
    case 'purchase_vat':
      return purchaseVatDocuments(p);
    default:
      return sql`
        SELECT CASE m.movement_type WHEN 'adjustment' THEN 'stock_adjustment' WHEN 'count' THEN 'stock_count'
                 ELSE 'disposal' END AS type,
               m.doc_id AS id, coalesce(a.number, c.number, d.number) AS number, m.business_date, m.branch_id,
               -sum(m.qty_delta * m.unit_cost) AS amount
          FROM (${stockLossMovements(p)}) m
          LEFT JOIN stock_adjustment a ON m.movement_type = 'adjustment' AND a.id = m.doc_id
          LEFT JOIN stock_count c ON m.movement_type = 'count' AND c.id = m.doc_id
          LEFT JOIN disposal d ON m.movement_type = 'disposal' AND d.id = m.doc_id
         WHERE m.line = ${line}
         GROUP BY m.movement_type, m.doc_id, a.number, c.number, d.number, m.business_date, m.branch_id`;
  }
}

export interface LineDocument {
  type: PnlDocumentType;
  id: string;
  number: string;
  businessDate: string;
  branchCode: string;
  amount: string;
}

/** A page of the documents behind a line, the oldest first, with how many there are and what they add up to. */
export async function findLineDocuments(
  db: Queryable,
  p: PnlPeriod,
  query: { line: PnlLine; categoryId: string | null; page: number; pageSize: number },
): Promise<{ documents: LineDocument[]; total: number; sum: string }> {
  const docs = lineDocuments(p, query.line, query.categoryId);
  const page = await sql<LineDocument>`
      SELECT d.type, d.id, d.number, to_json(d.business_date)#>>'{}' AS "businessDate", b.code AS "branchCode",
             d.amount::numeric(16, 2)::text AS amount
        FROM (${docs}) d JOIN branch b ON b.id = d.branch_id
       ORDER BY d.business_date, d.number, d.type
       LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`.execute(db);
  const totals = await sql<{ total: number; sum: string }>`
    SELECT count(*)::int AS total, coalesce(sum(d.amount), 0)::numeric(16, 2)::text AS sum FROM (${docs}) d
  `.execute(db);
  return { documents: page.rows, ...totals.rows[0]! };
}
