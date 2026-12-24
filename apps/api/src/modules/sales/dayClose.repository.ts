import type { DayReport, PaymentMethodKind } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;

type Method = DayReport['methods'][number]['method'];

interface MethodColumns {
  id: string;
  code: string;
  nameEn: string;
  nameAm: string | null;
  kind: string;
}

const methodOf = (row: MethodColumns): Method => ({
  id: row.id,
  code: row.code,
  nameEn: row.nameEn,
  nameAm: row.nameAm,
  kind: row.kind as PaymentMethodKind,
});

/** The close of a branch's business day, if it was closed. */
export async function findDayClose(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<NonNullable<DayReport['close']> | undefined> {
  const row = await db
    .selectFrom('day_close as d')
    .innerJoin('app_user as u', 'u.id', 'd.closed_by')
    .select([iso('d.closed_at').as('closedAt'), 'u.id as userId', 'u.full_name as userName', 'd.note'])
    .where('d.branch_id', '=', branchId)
    .where('d.business_date', '=', date)
    .executeTakeFirst();
  return row && { closedAt: row.closedAt, closedBy: { id: row.userId, name: row.userName }, note: row.note };
}

export async function insertDayClose(
  db: Queryable,
  close: { branchId: string; businessDate: string; note: string | null; userId: string },
): Promise<string> {
  const { id } = await db
    .insertInto('day_close')
    .values({ branch_id: close.branchId, business_date: close.businessDate, note: close.note, closed_by: close.userId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** The branch's shifts of that day or before that are still open: they keep the day from closing. */
export async function findOpenShiftsThrough(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<{ id: string; number: string }[]> {
  return db
    .selectFrom('shift')
    .select(['id', 'number'])
    .where('branch_id', '=', branchId)
    .where('business_date', '<=', date)
    .where('status', '=', 'open')
    .orderBy('number')
    .execute();
}

type Counted = DayReport['sales'];

/** How many sales, voids and returns the day has, and what they came to. */
export async function findDayDocuments(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<{ sales: Counted; voids: Counted; returns: Counted; lateEntries: Counted }> {
  const counted = (count: string, total: string) => ({ count: Number(count), total });
  const totals = await sql<{ kind: string; count: string; total: string }>`
    SELECT 'sales' AS kind, count(*)::text AS count, coalesce(sum(total), 0)::numeric(14, 2)::text AS total
      FROM sale WHERE branch_id = ${branchId} AND business_date = ${date}
    UNION ALL
    SELECT 'voids', count(*)::text, coalesce(sum(s.total), 0)::numeric(14, 2)::text
      FROM sale_void v JOIN sale s ON s.id = v.sale_id WHERE v.branch_id = ${branchId} AND v.business_date = ${date}
    UNION ALL
    SELECT 'returns', count(*)::text, coalesce(sum(total), 0)::numeric(14, 2)::text
      FROM sale_return WHERE branch_id = ${branchId} AND business_date = ${date}
    UNION ALL
    SELECT 'lateEntries', count(*)::text, coalesce(sum(total), 0)::numeric(14, 2)::text
      FROM sale WHERE branch_id = ${branchId} AND business_date = ${date} AND occurred_at IS NOT NULL
  `.execute(db);
  const of = (kind: string) => {
    const row = totals.rows.find((r) => r.kind === kind);
    return row ? counted(row.count, row.total) : { count: 0, total: '0.00' };
  };
  return { sales: of('sales'), voids: of('voids'), returns: of('returns'), lateEntries: of('lateEntries') };
}

/**
 * What each payment method took in the day's sales and gave back in its voids (the sale's own payments) and returns
 * (the refund), in the methods' counter order.
 */
export async function findDayMethods(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<{ method: Method; sortOrder: number; taken: string; refunded: string }[]> {
  const { rows } = await sql<MethodColumns & { sortOrder: number; taken: string; refunded: string }>`
    SELECT m.id, m.code, m.name_en AS "nameEn", m.name_am AS "nameAm", m.kind, m.sort_order AS "sortOrder",
           sum(x.taken)::numeric(14, 2)::text AS taken, sum(x.refunded)::numeric(14, 2)::text AS refunded
    FROM (
      SELECT p.payment_method_id AS method_id, p.amount AS taken, 0::numeric(14, 2) AS refunded
        FROM sale_payment p JOIN sale s ON s.id = p.sale_id
       WHERE s.branch_id = ${branchId} AND s.business_date = ${date}
      UNION ALL
      SELECT p.payment_method_id, 0, p.amount
        FROM sale_void v JOIN sale_payment p ON p.sale_id = v.sale_id
       WHERE v.branch_id = ${branchId} AND v.business_date = ${date}
      UNION ALL
      SELECT r.refund_method_id, 0, r.total
        FROM sale_return r
       WHERE r.branch_id = ${branchId} AND r.business_date = ${date}
    ) x
    JOIN payment_method m ON m.id = x.method_id
    GROUP BY m.id
  `.execute(db);
  return rows.map((row) => ({
    method: methodOf(row),
    sortOrder: row.sortOrder,
    taken: row.taken,
    refunded: row.refunded,
  }));
}

/** Every reference given with the day's payments and refunds, oldest first. */
export async function findDayReferences(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<DayReport['references']> {
  const { rows } = await sql<
    MethodColumns & {
      refKind: string;
      number: string;
      reference: string;
      payer: string | null;
      amount: string;
      createdAt: string;
    }
  >`
    SELECT m.id, m.code, m.name_en AS "nameEn", m.name_am AS "nameAm", m.kind,
           x.ref_kind AS "refKind", x.number, x.reference, x.payer, x.amount::text AS amount,
           to_json(x.created_at)#>>'{}' AS "createdAt"
    FROM (
      SELECT 'sale' AS ref_kind, s.number, p.reference, p.payer, p.amount, p.payment_method_id AS method_id,
             s.created_at
        FROM sale_payment p JOIN sale s ON s.id = p.sale_id
       WHERE s.branch_id = ${branchId} AND s.business_date = ${date} AND p.reference IS NOT NULL
      UNION ALL
      SELECT 'void', v.number, p.reference, p.payer, -p.amount, p.payment_method_id, v.created_at
        FROM sale_void v JOIN sale_payment p ON p.sale_id = v.sale_id
       WHERE v.branch_id = ${branchId} AND v.business_date = ${date} AND p.reference IS NOT NULL
      UNION ALL
      SELECT 'return', r.number, r.refund_reference, NULL, -r.total, r.refund_method_id, r.created_at
        FROM sale_return r
       WHERE r.branch_id = ${branchId} AND r.business_date = ${date} AND r.refund_reference IS NOT NULL
    ) x
    JOIN payment_method m ON m.id = x.method_id
    ORDER BY x.created_at, x.number
  `.execute(db);
  return rows.map((row) => ({
    method: methodOf(row),
    kind: row.refKind as DayReport['references'][number]['kind'],
    number: row.number,
    reference: row.reference,
    payer: row.payer,
    amount: row.amount,
    createdAt: row.createdAt,
  }));
}

/** The shifts opened on the day, with their cash. */
export async function findDayShifts(db: Queryable, branchId: string, date: string): Promise<DayReport['shifts']> {
  const rows = await db
    .selectFrom('shift as s')
    .innerJoin('app_user as u', 'u.id', 's.user_id')
    .innerJoin('cash_drawer as d', 'd.id', 's.cash_drawer_id')
    .select([
      's.id',
      's.number',
      'u.id as userId',
      'u.full_name as userName',
      'd.name as drawer',
      's.status',
      sql<string>`s.opening_float::text`.as('openingFloat'),
      sql<string | null>`s.expected_cash::text`.as('expectedCash'),
      sql<string | null>`s.counted_cash::text`.as('countedCash'),
      sql<string | null>`s.variance::text`.as('variance'),
    ])
    .where('s.branch_id', '=', branchId)
    .where('s.business_date', '=', date)
    .orderBy('s.number')
    .execute();
  return rows.map(({ userId, userName, status, ...row }) => ({
    ...row,
    cashier: { id: userId, name: userName },
    status: status as 'open' | 'closed',
  }));
}
