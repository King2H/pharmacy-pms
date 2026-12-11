import { searchTokens, type PaymentMethod, type PaymentMethodKind, type PaymentMethodQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

function methodQuery(db: Queryable) {
  return db
    .selectFrom('payment_method')
    .select([
      'id',
      'code',
      'name_en as nameEn',
      'name_am as nameAm',
      sql<PaymentMethodKind>`kind`.as('kind'),
      'requires_reference as requiresReference',
      'sort_order as sortOrder',
      'is_active as isActive',
    ]);
}

export async function findPaymentMethod(db: Queryable, id: string): Promise<PaymentMethod | undefined> {
  return methodQuery(db).where('id', '=', id).executeTakeFirst();
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** Payment methods in counter order; every word of the search must appear in a name or the code. */
export async function findPaymentMethods(db: Queryable, query: PaymentMethodQuery): Promise<PaymentMethod[]> {
  let filtered = methodQuery(db);
  for (const token of query.search ? searchTokens(query.search) : []) {
    filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  return filtered
    .orderBy('sort_order')
    .orderBy(sql`lower(name_en)`)
    .execute();
}

/** Whether another method has this code, English name (any letter case) or, for cash and credit, this kind. */
export async function paymentMethodTaken(
  db: Queryable,
  key: 'code' | 'nameEn' | 'kind',
  value: string,
  exceptId?: string,
): Promise<boolean> {
  const condition = {
    code: sql<boolean>`code = ${value}`,
    nameEn: sql<boolean>`lower(name_en) = lower(${value})`,
    kind: sql<boolean>`kind = ${value}`,
  }[key];
  let query = db.selectFrom('payment_method').select('id').where(condition);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

export async function insertPaymentMethod(
  db: Queryable,
  method: Omit<PaymentMethod, 'id' | 'isActive'>,
  userId: string | null,
): Promise<string> {
  const row = await db
    .insertInto('payment_method')
    .values({
      code: method.code,
      name_en: method.nameEn,
      name_am: method.nameAm,
      kind: method.kind,
      requires_reference: method.requiresReference,
      sort_order: method.sortOrder,
      created_by: userId,
      updated_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updatePaymentMethod(
  db: Queryable,
  id: string,
  changes: Partial<Pick<PaymentMethod, 'nameEn' | 'nameAm' | 'requiresReference' | 'sortOrder' | 'isActive'>> & {
    userId: string | null;
  },
): Promise<void> {
  const columns = {
    nameEn: 'name_en',
    nameAm: 'name_am',
    requiresReference: 'requires_reference',
    sortOrder: 'sort_order',
    isActive: 'is_active',
  } as const;
  const set: Record<string, unknown> = { updated_by: changes.userId };
  for (const [field, column] of Object.entries(columns)) {
    const value = changes[field as keyof typeof columns];
    if (value !== undefined) set[column] = value;
  }
  await db.updateTable('payment_method').set(set).where('id', '=', id).execute();
}
