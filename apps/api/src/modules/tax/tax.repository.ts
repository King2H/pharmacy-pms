import { sql } from 'kysely';
import type { TaxCategory, TaxRateKind, TaxRegime } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

export interface RegimeRow {
  id: string;
  regime: TaxRegime;
  effectiveFrom: string;
  reason: string;
  createdBy: string | null;
  approvedBy: string | null;
  createdAt: string;
}

export interface RateRow {
  id: string;
  kind: TaxRateKind;
  effectiveFrom: string;
  ratePercent: string;
  threshold: string | null;
  reason: string;
  createdBy: string | null;
  approvedBy: string | null;
  createdAt: string;
}

/** Tax changes are made one at a time, so two changes for the same day cannot race past the check. */
export async function holdTaxRules(db: Queryable): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.tax_rules'))`.execute(db);
}

export async function findRegimes(db: Queryable): Promise<RegimeRow[]> {
  return db
    .selectFrom('tax_regime as r')
    .leftJoin('app_user as c', 'c.id', 'r.created_by')
    .leftJoin('approval as a', 'a.id', 'r.approval_id')
    .leftJoin('app_user as ap', 'ap.id', 'a.approved_by')
    .select([
      'r.id',
      sql<TaxRegime>`r.regime`.as('regime'),
      'r.effective_from as effectiveFrom',
      'r.reason',
      'c.full_name as createdBy',
      'ap.full_name as approvedBy',
      sql<string>`to_json(r.created_at)#>>'{}'`.as('createdAt'),
    ])
    .orderBy('r.effective_from', 'desc')
    .execute();
}

export async function findRates(db: Queryable, kind?: TaxRateKind): Promise<RateRow[]> {
  let query = db
    .selectFrom('tax_rate as r')
    .leftJoin('app_user as c', 'c.id', 'r.created_by')
    .leftJoin('approval as a', 'a.id', 'r.approval_id')
    .leftJoin('app_user as ap', 'ap.id', 'a.approved_by')
    .select([
      'r.id',
      sql<TaxRateKind>`r.kind`.as('kind'),
      'r.effective_from as effectiveFrom',
      sql<string>`r.rate_percent::text`.as('ratePercent'),
      sql<string | null>`r.threshold::text`.as('threshold'),
      'r.reason',
      'c.full_name as createdBy',
      'ap.full_name as approvedBy',
      sql<string>`to_json(r.created_at)#>>'{}'`.as('createdAt'),
    ])
    .orderBy('r.effective_from', 'desc')
    .orderBy('r.kind');
  if (kind) query = query.where('r.kind', '=', kind);
  return query.execute();
}

export async function insertRegime(
  db: Queryable,
  change: { regime: TaxRegime; effectiveFrom: string; reason: string; approvalId: string; userId: string },
): Promise<string> {
  const row = await db
    .insertInto('tax_regime')
    .values({
      regime: change.regime,
      effective_from: change.effectiveFrom,
      reason: change.reason,
      approval_id: change.approvalId,
      created_by: change.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function insertRate(
  db: Queryable,
  change: {
    kind: TaxRateKind;
    effectiveFrom: string;
    ratePercent: string;
    threshold: string | null;
    reason: string;
    approvalId: string;
    userId: string;
  },
): Promise<string> {
  const row = await db
    .insertInto('tax_rate')
    .values({
      kind: change.kind,
      effective_from: change.effectiveFrom,
      rate_percent: change.ratePercent,
      threshold: change.threshold,
      reason: change.reason,
      approval_id: change.approvalId,
      created_by: change.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function deleteRegime(db: Queryable, id: string): Promise<void> {
  await db.deleteFrom('tax_regime').where('id', '=', id).execute();
}

export async function deleteRate(db: Queryable, id: string): Promise<void> {
  await db.deleteFrom('tax_rate').where('id', '=', id).execute();
}

// The summary: every branch, by business date.

export interface DailySales {
  day: string;
  sales: string;
  salesVat: string;
  returns: string;
  returnsVat: string;
}

/** Sales (voided ones left out) and returns, tax included, by business date. */
export async function findDailySales(db: Queryable, from: string, to: string): Promise<DailySales[]> {
  const { rows } = await sql<DailySales>`
    WITH sold AS (
      SELECT s.business_date AS day, sum(l.line_total) AS sales, sum(l.tax_amount) AS sales_vat
        FROM sale s JOIN sale_line l ON l.sale_id = s.id
       WHERE s.business_date BETWEEN ${from} AND ${to}
         AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id)
       GROUP BY s.business_date
    ), returned AS (
      SELECT r.business_date AS day, sum(l.amount) AS returns, sum(l.tax_amount) AS returns_vat
        FROM sale_return r JOIN sale_return_line l ON l.sale_return_id = r.id
       WHERE r.business_date BETWEEN ${from} AND ${to}
       GROUP BY r.business_date
    )
    SELECT to_json(coalesce(sold.day, returned.day))#>>'{}' AS day,
           coalesce(sold.sales, 0)::numeric(16, 2)::text AS sales,
           coalesce(sold.sales_vat, 0)::numeric(16, 2)::text AS "salesVat",
           coalesce(returned.returns, 0)::numeric(16, 2)::text AS returns,
           coalesce(returned.returns_vat, 0)::numeric(16, 2)::text AS "returnsVat"
      FROM sold FULL JOIN returned ON returned.day = sold.day
     ORDER BY 1
  `.execute(db);
  return rows;
}

export interface DailyInputVat {
  day: string;
  supplierInvoices: string;
  creditNotes: string;
  expenses: string;
}

/** VAT on supplier invoices, on credit notes (voided ones left out) and on expenses (voided left out), by date. */
export async function findDailyInputVat(db: Queryable, from: string, to: string): Promise<DailyInputVat[]> {
  const { rows } = await sql<DailyInputVat>`
    WITH vat AS (
      SELECT invoice_date AS day, tax_amount AS invoices, 0 AS notes, 0 AS expenses
        FROM supplier_invoice WHERE invoice_date BETWEEN ${from} AND ${to}
      UNION ALL
      SELECT note_date, 0, tax_amount, 0
        FROM supplier_credit_note WHERE note_date BETWEEN ${from} AND ${to} AND status <> 'voided'
      UNION ALL
      SELECT expense_date, 0, 0, vat_amount
        FROM expense WHERE expense_date BETWEEN ${from} AND ${to} AND status <> 'voided'
    )
    SELECT to_json(day)#>>'{}' AS day,
           sum(invoices)::numeric(16, 2)::text AS "supplierInvoices",
           sum(notes)::numeric(16, 2)::text AS "creditNotes",
           sum(expenses)::numeric(16, 2)::text AS expenses
      FROM vat GROUP BY day ORDER BY day
  `.execute(db);
  return rows;
}

export interface OutputVatByRate {
  category: TaxCategory;
  ratePercent: string;
  sales: string;
  vat: string;
  returns: string;
  returnsVat: string;
}

/** Sales and returns by the tax category and rate their lines kept; a return counts at the rate of its sale. */
export async function findOutputVatByRate(db: Queryable, from: string, to: string): Promise<OutputVatByRate[]> {
  const { rows } = await sql<OutputVatByRate>`
    WITH lines AS (
      SELECT l.tax_category, l.tax_rate, l.line_total AS sales, l.tax_amount AS vat, 0 AS returns, 0 AS returns_vat
        FROM sale s JOIN sale_line l ON l.sale_id = s.id
       WHERE s.business_date BETWEEN ${from} AND ${to}
         AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id)
      UNION ALL
      SELECT sl.tax_category, sl.tax_rate, 0, 0, rl.amount, rl.tax_amount
        FROM sale_return r
        JOIN sale_return_line rl ON rl.sale_return_id = r.id
        JOIN sale_line sl ON sl.id = rl.sale_line_id
       WHERE r.business_date BETWEEN ${from} AND ${to}
    )
    SELECT tax_category AS category, tax_rate::text AS "ratePercent",
           sum(sales)::numeric(16, 2)::text AS sales, sum(vat)::numeric(16, 2)::text AS vat,
           sum(returns)::numeric(16, 2)::text AS returns, sum(returns_vat)::numeric(16, 2)::text AS "returnsVat"
      FROM lines GROUP BY tax_category, tax_rate ORDER BY tax_rate DESC, tax_category
  `.execute(db);
  return rows;
}
