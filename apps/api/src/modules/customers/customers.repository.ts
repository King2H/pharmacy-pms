import { searchTokens, type Customer, type CustomerQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

function customerQuery(db: Queryable) {
  return db
    .selectFrom('customer')
    .select([
      'id',
      'code',
      'name',
      'tin',
      'contact_name as contactName',
      'phone',
      'address',
      sql<string>`credit_limit::text`.as('creditLimit'),
      'payment_terms_days as paymentTermsDays',
      'notes',
      'is_active as isActive',
    ]);
}

export async function findCustomer(db: Queryable, id: string): Promise<Customer | undefined> {
  return customerQuery(db).where('id', '=', id).executeTakeFirst();
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Customers matching a query, by name, a page at a time. Every word of the search must appear somewhere in the
 * customer's name, code, TIN or phone, with Ethiopic homophones alike.
 */
export async function findCustomers(
  db: Queryable,
  query: CustomerQuery,
): Promise<{ customers: Customer[]; total: number }> {
  let filtered = customerQuery(db);
  for (const token of query.search ? searchTokens(query.search) : []) {
    filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  const [customers, count] = await Promise.all([
    filtered
      .orderBy(sql`lower(name)`)
      .orderBy('code')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { customers, total: Number(count.total) };
}

export type CustomerKey = 'code' | 'name' | 'tin';

/** Whether another customer has this code, name (in any letter case) or TIN. */
export async function customerTaken(
  db: Queryable,
  key: CustomerKey,
  value: string,
  exceptId?: string,
): Promise<boolean> {
  let query = db
    .selectFrom('customer')
    .select('id')
    .where(key === 'name' ? sql<boolean>`lower(name) = lower(${value})` : sql<boolean>`${sql.ref(key)} = ${value}`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

/** The next code of the C00001 series. */
export async function nextCustomerCode(db: Queryable): Promise<string> {
  const { rows } = await sql<{ code: string }>`
    SELECT 'C' || lpad(nextval('customer_code_seq')::text, 5, '0') AS code`.execute(db);
  return (rows[0] as { code: string }).code;
}

export type NewCustomer = Omit<Customer, 'id' | 'isActive'>;

export async function insertCustomer(db: Queryable, customer: NewCustomer, userId: string | null): Promise<string> {
  const row = await db
    .insertInto('customer')
    .values({
      code: customer.code,
      name: customer.name,
      tin: customer.tin,
      contact_name: customer.contactName,
      phone: customer.phone,
      address: customer.address,
      credit_limit: customer.creditLimit,
      payment_terms_days: customer.paymentTermsDays,
      notes: customer.notes,
      created_by: userId,
      updated_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateCustomer(
  db: Queryable,
  id: string,
  changes: Partial<Omit<Customer, 'id' | 'code'>> & { userId: string | null },
): Promise<void> {
  const columns = {
    name: 'name',
    tin: 'tin',
    contactName: 'contact_name',
    phone: 'phone',
    address: 'address',
    creditLimit: 'credit_limit',
    paymentTermsDays: 'payment_terms_days',
    notes: 'notes',
    isActive: 'is_active',
  } as const;
  const set: Record<string, unknown> = { updated_by: changes.userId };
  for (const [field, column] of Object.entries(columns)) {
    const value = changes[field as keyof typeof columns];
    if (value !== undefined) set[column] = value;
  }
  await db.updateTable('customer').set(set).where('id', '=', id).execute();
}
