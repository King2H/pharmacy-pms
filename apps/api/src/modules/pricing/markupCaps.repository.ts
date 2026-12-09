import type { MarkupCap } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const capQuery = (db: Queryable) =>
  db
    .selectFrom('product_category as k')
    .leftJoin('category_markup_cap as c', 'c.category_id', 'k.id')
    .select([
      'k.id as categoryId',
      'k.code',
      'k.name_en as nameEn',
      'k.name_am as nameAm',
      'k.is_active as isActive',
      sql<string | null>`c.max_markup_percent::text`.as('maxMarkupPercent'),
    ]);

export async function findCaps(db: Queryable): Promise<MarkupCap[]> {
  return capQuery(db).orderBy('k.name_en').execute();
}

export async function findCap(db: Queryable, categoryId: string): Promise<MarkupCap | undefined> {
  return capQuery(db).where('k.id', '=', categoryId).executeTakeFirst();
}

export async function upsertCap(
  db: Queryable,
  categoryId: string,
  percent: string,
  userId: string | null,
): Promise<void> {
  await db
    .insertInto('category_markup_cap')
    .values({ category_id: categoryId, max_markup_percent: percent, updated_by: userId })
    .onConflict((oc) => oc.column('category_id').doUpdateSet({ max_markup_percent: percent, updated_by: userId }))
    .execute();
}

export async function deleteCap(db: Queryable, categoryId: string): Promise<void> {
  await db.deleteFrom('category_markup_cap').where('category_id', '=', categoryId).execute();
}
