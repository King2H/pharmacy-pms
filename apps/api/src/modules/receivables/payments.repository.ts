import {
  searchTokens,
  type CustomerPayment,
  type CustomerPaymentQuery,
  type CustomerPaymentStatus,
  type CustomerPaymentSummary,
  type DayReport,
  type PaymentMethodKind,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import type { OpenSale } from './receivables.policy.js';

/**
 * Customer payments and what they settle (#128). An allocation counts while its payment is posted and its sale not
 * voided; what a posted payment has not allocated (so counted) is on account.
 */

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;

/** What a payment `p` keeps on account: its amount less the allocations that count; nothing once voided. */
const unallocated = sql<string>`(CASE WHEN p.status = 'posted' THEN p.amount - coalesce((
    SELECT sum(a.amount) FROM customer_payment_allocation a
    WHERE a.customer_payment_id = p.id AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = a.sale_id)
  ), 0) ELSE 0 END)::numeric(16, 2)::text`;

const customerRef = sql<CustomerPaymentSummary['customer']>`jsonb_build_object(
  'id', c.id, 'code', c.code, 'name', c.name)`;
const methodRef = sql<CustomerPaymentSummary['method']>`jsonb_build_object(
  'id', m.id, 'code', m.code, 'nameEn', m.name_en, 'nameAm', m.name_am, 'kind', m.kind)`;

function paymentQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('customer_payment as p')
    .innerJoin('customer as c', 'c.id', 'p.customer_id')
    .innerJoin('payment_method as m', 'm.id', 'p.payment_method_id')
    .where('p.branch_id', '=', branchId)
    .select([
      'p.id',
      'p.number',
      iso('p.payment_date').as('paymentDate'),
      customerRef.as('customer'),
      methodRef.as('method'),
      'p.reference',
      sql<string>`p.amount::text`.as('amount'),
      unallocated.as('unallocated'),
      sql<CustomerPaymentStatus>`p.status`.as('status'),
      iso('p.created_at').as('createdAt'),
    ]);
}

export async function findPayments(
  db: Queryable,
  branchId: string,
  query: CustomerPaymentQuery,
): Promise<{ payments: CustomerPaymentSummary[]; total: number; totalAmount: string }> {
  let matching = paymentQuery(db, branchId);
  if (query.from) matching = matching.where('p.payment_date', '>=', query.from);
  if (query.to) matching = matching.where('p.payment_date', '<=', query.to);
  if (query.customerId) matching = matching.where('p.customer_id', '=', query.customerId);
  const listed = query.status === 'all' ? matching : matching.where('p.status', '=', query.status);
  const [payments, count, posted] = await Promise.all([
    listed
      .orderBy('p.payment_date', 'desc')
      .orderBy('p.number', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    listed
      .clearSelect()
      .select(sql<string>`count(*)`.as('total'))
      .executeTakeFirstOrThrow(),
    matching
      .clearSelect()
      .where('p.status', '=', 'posted')
      .select(sql<string>`coalesce(sum(p.amount), 0)::text`.as('amount'))
      .executeTakeFirstOrThrow(),
  ]);
  return { payments, total: Number(count.total), totalAmount: posted.amount };
}

export type PaymentRow = Omit<CustomerPayment, 'allocations' | 'customerBalance'> & { shiftId: string | null };

export async function findPayment(
  db: Queryable,
  branchId: string,
  id: string,
  lock = false,
): Promise<PaymentRow | undefined> {
  let query = paymentQuery(db, branchId)
    .innerJoin('app_user as creator', 'creator.id', 'p.created_by')
    .leftJoin('app_user as voider', 'voider.id', 'p.voided_by')
    .leftJoin('shift as s', 's.id', 'p.shift_id')
    .select([
      'p.payer',
      'p.notes',
      'p.shift_id as shiftId',
      sql<PaymentRow['shift']>`CASE WHEN s.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', s.id, 'number', s.number) END`.as('shift'),
      sql<PaymentRow['createdBy']>`jsonb_build_object('id', creator.id, 'name', creator.full_name)`.as('createdBy'),
      'p.void_reason as voidReason',
      sql<string | null>`to_json(p.void_date)#>>'{}'`.as('voidDate'),
      sql<PaymentRow['voidedBy']>`CASE WHEN voider.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', voider.id, 'name', voider.full_name) END`.as('voidedBy'),
      sql<string | null>`to_json(p.voided_at)#>>'{}'`.as('voidedAt'),
    ])
    .where('p.id', '=', id);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF p`);
  return query.executeTakeFirst();
}

export async function findAllocations(db: Queryable, paymentId: string): Promise<CustomerPayment['allocations']> {
  return db
    .selectFrom('customer_payment_allocation as a')
    .innerJoin('sale as s', 's.id', 'a.sale_id')
    .select([
      'a.sale_id as saleId',
      's.number as saleNumber',
      iso('s.business_date').as('saleDate'),
      sql<string>`a.amount::text`.as('amount'),
      sql<boolean>`NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = a.sale_id)`.as('counts'),
      iso('a.created_at').as('createdAt'),
    ])
    .where('a.customer_payment_id', '=', paymentId)
    .orderBy('a.created_at')
    .orderBy('s.business_date')
    .orderBy('s.number')
    .execute();
}

export interface NewPayment {
  number: string;
  branchId: string;
  customerId: string;
  paymentDate: string;
  methodId: string;
  reference: string | null;
  payer: string | null;
  notes: string | null;
  amount: string;
  shiftId: string | null;
  userId: string;
  idempotencyKey: string;
  requestHash: string;
}

export async function insertPayment(db: Queryable, payment: NewPayment): Promise<string> {
  const { id } = await db
    .insertInto('customer_payment')
    .values({
      number: payment.number,
      branch_id: payment.branchId,
      customer_id: payment.customerId,
      payment_date: payment.paymentDate,
      payment_method_id: payment.methodId,
      reference: payment.reference,
      payer: payment.payer,
      notes: payment.notes,
      amount: payment.amount,
      shift_id: payment.shiftId,
      created_by: payment.userId,
      idempotency_key: payment.idempotencyKey,
      request_hash: payment.requestHash,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export async function insertAllocations(
  db: Queryable,
  paymentId: string,
  lines: readonly { saleId: string; amount: string }[],
  userId: string,
): Promise<void> {
  if (lines.length === 0) return;
  await db
    .insertInto('customer_payment_allocation')
    .values(
      lines.map((line) => ({
        customer_payment_id: paymentId,
        sale_id: line.saleId,
        amount: line.amount,
        created_by: userId,
      })),
    )
    .execute();
}

export async function markPaymentVoided(
  db: Queryable,
  id: string,
  change: { reason: string; voidDate: string; userId: string },
): Promise<void> {
  await db
    .updateTable('customer_payment')
    .set({
      status: 'voided',
      void_reason: change.reason,
      void_date: change.voidDate,
      voided_by: change.userId,
      voided_at: sql<string>`now()`,
    })
    .where('id', '=', id)
    .execute();
}

// What customers owe

/** The credit sales `customer_id` (or every customer, when null) still owes on, oldest first. */
const openSalesSql = (customerId: string | null) => sql`
  WITH credit AS (
    SELECT e.customer_id, e.sale_id, sum(e.amount) AS credit
      FROM customer_credit_entry e
     WHERE e.sale_id IS NOT NULL AND (${customerId}::uuid IS NULL OR e.customer_id = ${customerId}::uuid)
     GROUP BY e.customer_id, e.sale_id
  ), paid AS (
    SELECT a.sale_id, sum(a.amount) AS paid
      FROM customer_payment_allocation a
      JOIN customer_payment p ON p.id = a.customer_payment_id AND p.status = 'posted'
     WHERE (${customerId}::uuid IS NULL OR p.customer_id = ${customerId}::uuid)
     GROUP BY a.sale_id
  )
  SELECT c.customer_id AS "customerId", s.id AS "saleId", s.number, to_json(s.business_date)#>>'{}' AS "businessDate",
         c.credit::text AS credit, coalesce(paid.paid, 0)::text AS paid,
         (c.credit - coalesce(paid.paid, 0))::text AS owed
    FROM credit c
    JOIN sale s ON s.id = c.sale_id
    LEFT JOIN paid ON paid.sale_id = c.sale_id
   WHERE c.credit - coalesce(paid.paid, 0) > 0
   ORDER BY s.business_date, s.created_at, s.number`;

export type OpenSaleRow = OpenSale & { customerId: string; credit: string; paid: string };

/**
 * The credit sales a customer (or every customer) still owes on, oldest first: their credit less returns refunded to
 * credit, less the allocations that count. A voided sale owes nothing.
 */
export async function findOpenSales(db: Queryable, customerId: string | null): Promise<OpenSaleRow[]> {
  return (await openSalesSql(customerId).execute(db)).rows as OpenSaleRow[];
}

/** What each customer (or one) has paid and not yet allocated, by customer. */
export async function findOnAccount(db: Queryable, customerId: string | null): Promise<Map<string, string>> {
  const { rows } = await sql<{ customerId: string; onAccount: string }>`
    SELECT p.customer_id AS "customerId", sum(${unallocated}::numeric)::text AS "onAccount"
      FROM customer_payment p
     WHERE p.status = 'posted' AND (${customerId}::uuid IS NULL OR p.customer_id = ${customerId}::uuid)
     GROUP BY p.customer_id`.execute(db);
  return new Map(rows.map((row) => [row.customerId, row.onAccount]));
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

export interface AccountCustomer {
  id: string;
  code: string;
  name: string;
  paymentTermsDays: number;
  creditLimit: string;
}

/** Customers by name, found by search, among those given. */
export async function findAccountCustomers(
  db: Queryable,
  ids: readonly string[],
  search: string | undefined,
): Promise<AccountCustomer[]> {
  if (ids.length === 0) return [];
  let query = db
    .selectFrom('customer')
    .select([
      'id',
      'code',
      'name',
      'payment_terms_days as paymentTermsDays',
      sql<string>`credit_limit::text`.as('creditLimit'),
    ])
    .where('id', 'in', ids);
  for (const token of search ? searchTokens(search) : []) {
    query = query.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  }
  return query
    .orderBy(sql`lower(name)`)
    .orderBy('code')
    .execute();
}

// The day close (#94)

type DayMethod = DayReport['methods'][number]['method'];
const methodOf = (row: { methodId: string; code: string; nameEn: string; nameAm: string | null; kind: string }) =>
  ({
    id: row.methodId,
    code: row.code,
    nameEn: row.nameEn,
    nameAm: row.nameAm,
    kind: row.kind as PaymentMethodKind,
  }) satisfies DayMethod;

/** What customers paid by each method in a business day, less payments voided that day, with its counter order. */
export async function findDayReceived(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<{ method: DayMethod; sortOrder: number; received: string }[]> {
  const { rows } = await sql<{
    methodId: string;
    code: string;
    nameEn: string;
    nameAm: string | null;
    kind: string;
    sortOrder: number;
    received: string;
  }>`
    SELECT m.id AS "methodId", m.code, m.name_en AS "nameEn", m.name_am AS "nameAm", m.kind, m.sort_order AS "sortOrder",
           sum(x.amount)::numeric(14, 2)::text AS received
    FROM (
      SELECT payment_method_id, amount FROM customer_payment WHERE branch_id = ${branchId} AND payment_date = ${date}
      UNION ALL
      SELECT payment_method_id, -amount FROM customer_payment WHERE branch_id = ${branchId} AND void_date = ${date}
    ) x
    JOIN payment_method m ON m.id = x.payment_method_id
    GROUP BY m.id
  `.execute(db);
  return rows.map((row) => ({ method: methodOf(row), sortOrder: row.sortOrder, received: row.received }));
}

/** The references given with the day's customer payments, and taken back by the day's payment voids. */
export async function findDayPaymentReferences(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<DayReport['references']> {
  const { rows } = await sql<{
    methodId: string;
    code: string;
    nameEn: string;
    nameAm: string | null;
    kind: string;
    refKind: 'payment' | 'payment_void';
    number: string;
    reference: string;
    payer: string | null;
    amount: string;
    createdAt: string;
  }>`
    SELECT m.id AS "methodId", m.code, m.name_en AS "nameEn", m.name_am AS "nameAm", m.kind,
           x.ref_kind AS "refKind", x.number, x.reference, x.payer, x.amount::text AS amount,
           to_json(x.created_at)#>>'{}' AS "createdAt"
    FROM (
      SELECT 'payment' AS ref_kind, number, reference, payer, amount, payment_method_id, created_at
        FROM customer_payment WHERE branch_id = ${branchId} AND payment_date = ${date} AND reference IS NOT NULL
      UNION ALL
      SELECT 'payment_void', number, reference, payer, -amount, payment_method_id, voided_at
        FROM customer_payment WHERE branch_id = ${branchId} AND void_date = ${date} AND reference IS NOT NULL
    ) x
    JOIN payment_method m ON m.id = x.payment_method_id
  `.execute(db);
  return rows.map(({ refKind, methodId, code, nameEn, nameAm, kind, ...row }) => ({
    ...row,
    method: methodOf({ methodId, code, nameEn, nameAm, kind }),
    kind: refKind,
  }));
}

/** The day's customer payments, and how many were voided that day. */
export async function findDayPayments(
  db: Queryable,
  branchId: string,
  date: string,
): Promise<DayReport['customerPayments']> {
  const [payments, voided] = await Promise.all([
    db
      .selectFrom('customer_payment as p')
      .innerJoin('customer as c', 'c.id', 'p.customer_id')
      .innerJoin('payment_method as m', 'm.id', 'p.payment_method_id')
      .select([
        'p.id',
        'p.number',
        customerRef.as('customer'),
        methodRef.as('method'),
        'p.reference',
        'p.payer',
        sql<string>`p.amount::text`.as('amount'),
        sql<CustomerPaymentStatus>`p.status`.as('status'),
      ])
      .where('p.branch_id', '=', branchId)
      .where('p.payment_date', '=', date)
      .orderBy('p.number')
      .execute(),
    db
      .selectFrom('customer_payment')
      .select([
        sql<number>`count(*)::int`.as('count'),
        sql<string>`coalesce(sum(amount), 0)::numeric(14, 2)::text`.as('total'),
      ])
      .where('branch_id', '=', branchId)
      .where('void_date', '=', date)
      .executeTakeFirstOrThrow(),
  ]);
  const { rows } = await sql<{ total: string }>`
    SELECT coalesce(sum(amount), 0)::numeric(14, 2)::text AS total
      FROM customer_payment WHERE branch_id = ${branchId} AND payment_date = ${date}`.execute(db);
  return {
    received: { count: payments.length, total: (rows[0] as { total: string }).total },
    voided,
    payments,
  };
}
