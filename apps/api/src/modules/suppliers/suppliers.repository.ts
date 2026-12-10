import { searchTokens, type Supplier, type SupplierQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

function supplierQuery(db: Queryable) {
  return db
    .selectFrom('supplier')
    .select([
      'id',
      'code',
      'name',
      'tin',
      'licence_no as licenceNo',
      'contact_name as contactName',
      'phone',
      'email',
      'address',
      'payment_terms_days as paymentTermsDays',
      'notes',
      'is_active as isActive',
    ]);
}

export async function findSupplier(db: Queryable, id: string): Promise<Supplier | undefined> {
  return supplierQuery(db).where('id', '=', id).executeTakeFirst();
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Suppliers matching a query, by name. Every word of the search must appear somewhere in the supplier's name,
 * code, TIN or licence number, with Ethiopic homophones alike.
 */
export async function findSuppliers(
  db: Queryable,
  query: SupplierQuery,
): Promise<{ suppliers: Supplier[]; total: number }> {
  let filtered = supplierQuery(db);
  for (const token of query.search ? searchTokens(query.search) : []) {
    filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  const [suppliers, count] = await Promise.all([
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
  return { suppliers, total: Number(count.total) };
}

/** The unique facts of a supplier: another supplier may not share them. */
export type SupplierKey = 'code' | 'name' | 'tin';

/** Whether another supplier has this code, name (in any letter case) or TIN. */
export async function supplierTaken(
  db: Queryable,
  key: SupplierKey,
  value: string,
  exceptId?: string,
): Promise<boolean> {
  let query = db
    .selectFrom('supplier')
    .select('id')
    .where(key === 'name' ? sql<boolean>`lower(name) = lower(${value})` : sql<boolean>`${sql.ref(key)} = ${value}`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

/** Every supplier's code, name and TIN, to check an import against. */
export async function supplierIdentities(db: Queryable): Promise<{ code: string; name: string; tin: string | null }[]> {
  return db.selectFrom('supplier').select(['code', 'name', 'tin']).execute();
}

/** The next `count` codes of the S00001 series. */
export async function nextSupplierCodes(db: Queryable, count: number): Promise<string[]> {
  if (count === 0) return [];
  const { rows } = await sql<{ code: string }>`
    SELECT 'S' || lpad(nextval('supplier_code_seq')::text, 5, '0') AS code FROM generate_series(1, ${count})`.execute(
    db,
  );
  return rows.map((row) => row.code);
}

export interface NewSupplier {
  code: string;
  name: string;
  tin: string | null;
  licenceNo: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTermsDays: number;
  notes: string | null;
}

const row = (supplier: NewSupplier, userId: string | null) => ({
  code: supplier.code,
  name: supplier.name,
  tin: supplier.tin,
  licence_no: supplier.licenceNo,
  contact_name: supplier.contactName,
  phone: supplier.phone,
  email: supplier.email,
  address: supplier.address,
  payment_terms_days: supplier.paymentTermsDays,
  notes: supplier.notes,
  created_by: userId,
  updated_by: userId,
});

export async function insertSupplier(db: Queryable, supplier: NewSupplier, userId: string | null): Promise<string> {
  const inserted = await db
    .insertInto('supplier')
    .values(row(supplier, userId))
    .returning('id')
    .executeTakeFirstOrThrow();
  return inserted.id;
}

const BATCH = 1000;

/** Adds suppliers a thousand at a time; how many were added. */
export async function insertSuppliers(
  db: Queryable,
  suppliers: readonly NewSupplier[],
  userId: string | null,
): Promise<number> {
  for (let start = 0; start < suppliers.length; start += BATCH) {
    await db
      .insertInto('supplier')
      .values(suppliers.slice(start, start + BATCH).map((supplier) => row(supplier, userId)))
      .execute();
  }
  return suppliers.length;
}

export async function updateSupplier(
  db: Queryable,
  id: string,
  changes: Partial<Omit<NewSupplier, 'code'>> & { isActive?: boolean; userId: string | null },
): Promise<void> {
  const columns = {
    name: 'name',
    tin: 'tin',
    licenceNo: 'licence_no',
    contactName: 'contact_name',
    phone: 'phone',
    email: 'email',
    address: 'address',
    paymentTermsDays: 'payment_terms_days',
    notes: 'notes',
    isActive: 'is_active',
  } as const;
  const set: Record<string, unknown> = { updated_by: changes.userId };
  for (const [field, column] of Object.entries(columns)) {
    const value = changes[field as keyof typeof columns];
    if (value !== undefined) set[column] = value;
  }
  await db.updateTable('supplier').set(set).where('id', '=', id).execute();
}
