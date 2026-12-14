import {
  REFERENCE_KINDS,
  searchTokens,
  type PickListQuery,
  type ReferenceEntry,
  type ReferenceKind,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The table behind a kind: the kind comes from the validated URL, never straight from the client's text. */
const tableOf = (kind: ReferenceKind) => REFERENCE_KINDS[kind].table;

function entryQuery(db: Queryable, kind: ReferenceKind) {
  return db
    .selectFrom(tableOf(kind))
    .select(['id', 'code', 'name_en as nameEn', 'name_am as nameAm', 'is_active as isActive']);
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/**
 * A list's entries, by English name. With a search, every word must appear in the code or either name (Ethiopic
 * homophones alike), and names starting with the first word come first. A reference list holds tens to hundreds of
 * entries, so the key is computed as the rows are read.
 */
export async function findEntries(
  db: Queryable,
  kind: ReferenceKind,
  query: PickListQuery = { status: 'all' },
): Promise<ReferenceEntry[]> {
  let filtered = entryQuery(db, kind);
  const tokens = query.search ? searchTokens(query.search) : [];
  for (const token of tokens) {
    filtered = filtered.where(
      sql<boolean>`pms_search_key(code || ' ' || name_en || ' ' || name_am) LIKE ${`%${literal(token)}%`}`,
    );
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  if (tokens.length > 0) {
    const first = `${literal(tokens[0] as string)}%`;
    filtered = filtered.orderBy(
      sql`CASE WHEN pms_search_key(name_en) LIKE ${first} OR pms_search_key(name_am) LIKE ${first} OR pms_search_key(code) LIKE ${first} THEN 0 ELSE 1 END`,
    );
  }
  const ordered = filtered.orderBy('name_en').orderBy('code');
  return (query.limit === undefined ? ordered : ordered.limit(query.limit)).execute();
}

export async function findEntry(db: Queryable, kind: ReferenceKind, id: string): Promise<ReferenceEntry | undefined> {
  return entryQuery(db, kind).where('id', '=', id).executeTakeFirst();
}

export async function entryCodeExists(db: Queryable, kind: ReferenceKind, code: string): Promise<boolean> {
  const row = await db.selectFrom(tableOf(kind)).select('id').where('code', '=', code).executeTakeFirst();
  return row !== undefined;
}

export async function insertEntry(
  db: Queryable,
  kind: ReferenceKind,
  entry: { code: string; nameEn: string; nameAm: string; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto(tableOf(kind))
    .values({
      code: entry.code,
      name_en: entry.nameEn,
      name_am: entry.nameAm,
      created_by: entry.userId,
      updated_by: entry.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateEntry(
  db: Queryable,
  kind: ReferenceKind,
  id: string,
  changes: { nameEn?: string; nameAm?: string; isActive?: boolean; userId: string | null },
): Promise<void> {
  await db
    .updateTable(tableOf(kind))
    .set({
      ...(changes.nameEn !== undefined ? { name_en: changes.nameEn } : {}),
      ...(changes.nameAm !== undefined ? { name_am: changes.nameAm } : {}),
      ...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
      updated_by: changes.userId,
    })
    .where('id', '=', id)
    .execute();
}
