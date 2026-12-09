import { REFERENCE_KINDS, type ReferenceEntry, type ReferenceKind } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

/** The table behind a kind: the kind comes from the validated URL, never straight from the client's text. */
const tableOf = (kind: ReferenceKind) => REFERENCE_KINDS[kind].table;

function entryQuery(db: Queryable, kind: ReferenceKind) {
  return db
    .selectFrom(tableOf(kind))
    .select(['id', 'code', 'name_en as nameEn', 'name_am as nameAm', 'is_active as isActive']);
}

export async function findEntries(db: Queryable, kind: ReferenceKind): Promise<ReferenceEntry[]> {
  return entryQuery(db, kind).orderBy('name_en').orderBy('code').execute();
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
