import type { CustomerStatement } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;
const text = (column: string) => sql<string>`${sql.ref(column)}::text`;

/**
 * Credit taken by or given back to one customer goes one at a time, until the transaction ends: two counters
 * selling on credit to the same customer at once cannot both pass the limit.
 */
export async function lockCustomerCredit(db: Queryable, customerId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.customer_credit'), hashtext(${customerId}))`.execute(db);
}

/** What a customer owes now: the sum of their credit entries (ADR-0016). */
export async function findCustomerBalance(db: Queryable, customerId: string): Promise<string> {
  const row = await db
    .selectFrom('customer_credit_entry')
    .select(sql<string>`coalesce(sum(amount), 0)::text`.as('balance'))
    .where('customer_id', '=', customerId)
    .executeTakeFirstOrThrow();
  return row.balance;
}

/**
 * What is still owed on one sale: its credit less its void, its returns refunded to credit and the payments allocated
 * to it (#128).
 */
export async function findSaleCreditOwed(db: Queryable, saleId: string): Promise<string> {
  const { rows } = await sql<{ owed: string }>`
    SELECT (
      coalesce((SELECT sum(amount) FROM customer_credit_entry WHERE sale_id = ${saleId}), 0)
      - coalesce((
          SELECT sum(a.amount) FROM customer_payment_allocation a
          JOIN customer_payment p ON p.id = a.customer_payment_id AND p.status = 'posted'
          WHERE a.sale_id = ${saleId} AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = a.sale_id)
        ), 0)
    )::text AS owed`.execute(db);
  return (rows[0] as { owed: string }).owed;
}

/** What the customer owed before `from` (a business date). */
export async function findBalanceBefore(db: Queryable, customerId: string, from: string): Promise<string> {
  const row = await db
    .selectFrom('customer_credit_entry')
    .select(sql<string>`coalesce(sum(amount), 0)::text`.as('balance'))
    .where('customer_id', '=', customerId)
    .where('business_date', '<', sql<string>`${from}::date`)
    .executeTakeFirstOrThrow();
  return row.balance;
}

export type CreditEntryRow = Omit<CustomerStatement['entries'][number], 'balance'>;

/** The customer's entries from `from` to `to` (business dates), oldest first. */
export async function findCreditEntries(
  db: Queryable,
  customerId: string,
  from: string,
  to: string,
): Promise<CreditEntryRow[]> {
  return db
    .selectFrom('customer_credit_entry')
    .select([
      sql<CreditEntryRow['type']>`entry_type`.as('type'),
      sql<string>`doc_id`.as('documentId'),
      sql<string>`number`.as('number'),
      sql<string>`sale_number`.as('saleNumber'),
      iso('business_date').as('businessDate'),
      iso('created_at').as('createdAt'),
      text('amount').as('amount'),
    ])
    .where('customer_id', '=', customerId)
    .where('business_date', '>=', sql<string>`${from}::date`)
    .where('business_date', '<=', sql<string>`${to}::date`)
    .orderBy('created_at')
    .orderBy('number')
    .execute();
}
