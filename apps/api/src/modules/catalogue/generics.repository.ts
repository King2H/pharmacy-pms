import { searchTokens, type Generic, type PickListQuery } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

function genericQuery(db: Queryable) {
  return db
    .selectFrom('generic')
    .select(['id', 'inn_name as innName', 'atc_code as atcCode', 'notes', 'is_active as isActive']);
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/**
 * Generics by INN name. With a search, every word must appear in the INN name or ATC code, and names starting with
 * the first word come first.
 */
export async function findGenerics(db: Queryable, query: PickListQuery = { status: 'all' }): Promise<Generic[]> {
  let filtered = genericQuery(db);
  const tokens = query.search ? searchTokens(query.search) : [];
  for (const token of tokens) {
    filtered = filtered.where(
      sql<boolean>`pms_search_key(inn_name || ' ' || coalesce(atc_code, '')) LIKE ${`%${literal(token)}%`}`,
    );
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  if (tokens.length > 0) {
    const first = `${literal(tokens[0] as string)}%`;
    filtered = filtered.orderBy(
      sql`CASE WHEN pms_search_key(inn_name) LIKE ${first} OR pms_search_key(coalesce(atc_code, '')) LIKE ${first} THEN 0 ELSE 1 END`,
    );
  }
  const ordered = filtered.orderBy(sql`lower(inn_name)`);
  return (query.limit === undefined ? ordered : ordered.limit(query.limit)).execute();
}

export async function findGeneric(db: Queryable, id: string): Promise<Generic | undefined> {
  return genericQuery(db).where('id', '=', id).executeTakeFirst();
}

/** Another generic with this INN name, in any letter case. */
export async function genericNameTaken(db: Queryable, innName: string, exceptId?: string): Promise<boolean> {
  let query = db
    .selectFrom('generic')
    .select('id')
    .where(sql<boolean>`lower(inn_name) = lower(${innName})`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

export async function insertGeneric(
  db: Queryable,
  generic: { innName: string; atcCode: string | null; notes: string | null; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('generic')
    .values({
      inn_name: generic.innName,
      atc_code: generic.atcCode,
      notes: generic.notes,
      created_by: generic.userId,
      updated_by: generic.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateGeneric(
  db: Queryable,
  id: string,
  changes: {
    innName?: string;
    atcCode?: string | null;
    notes?: string | null;
    isActive?: boolean;
    userId: string | null;
  },
): Promise<void> {
  await db
    .updateTable('generic')
    .set({
      ...(changes.innName !== undefined ? { inn_name: changes.innName } : {}),
      ...(changes.atcCode !== undefined ? { atc_code: changes.atcCode } : {}),
      ...(changes.notes !== undefined ? { notes: changes.notes } : {}),
      ...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
      updated_by: changes.userId,
    })
    .where('id', '=', id)
    .execute();
}
