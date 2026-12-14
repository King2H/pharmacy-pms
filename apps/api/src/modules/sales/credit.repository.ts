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

/** What is still owed on one sale: its credit less its void and returns refunded to credit. */
export async function findSaleCreditOwed(db: Queryable, saleNumber: string): Promise<string> {
  const row = await db
    .selectFrom('customer_credit_entry')
    .select(sql<string>`coalesce(sum(amount), 0)::text`.as('owed'))
    .where('sale_number', '=', saleNumber)
    .executeTakeFirstOrThrow();
  return row.owed;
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
