import {
  searchTokens,
  type Facility,
  type FacilityKind,
  type FacilityQuery,
  type Prescriber,
  type PrescriberProfession,
  type PrescriberQuery,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const escaped = (text: string) => text.replace(/[\\%_]/g, '\\$&');
const containing = (text: string) => `%${escaped(text)}%`;

/** Copies the fields given (not undefined) into the columns they are stored in. */
function changed(changes: Record<string, unknown>, columns: Record<string, string>): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(columns)) {
    if (changes[field] !== undefined) set[column] = changes[field];
  }
  return set;
}

// Health facilities

function facilityQuery(db: Queryable) {
  return db
    .selectFrom('health_facility')
    .select(['id', 'name', sql<FacilityKind>`kind`.as('kind'), 'town', 'phone', 'is_active as isActive']);
}

export async function findFacility(db: Queryable, id: string): Promise<Facility | undefined> {
  return facilityQuery(db).where('id', '=', id).executeTakeFirst();
}

/** Facilities matching a query, a page at a time: names that start with the first word first, then by name. */
export async function findFacilities(
  db: Queryable,
  query: FacilityQuery,
): Promise<{ facilities: Facility[]; total: number }> {
  const tokens = query.search ? searchTokens(query.search) : [];
  let filtered = facilityQuery(db);
  for (const token of tokens) filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  const first = tokens[0];
  const ordered =
    first === undefined ? filtered : filtered.orderBy(sql`pms_search_key(name) LIKE ${`${escaped(first)}%`}`, 'desc');
  const [facilities, count] = await Promise.all([
    ordered
      .orderBy(sql`lower(name)`)
      .orderBy(sql`lower(coalesce(town, ''))`)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { facilities, total: Number(count.total) };
}

/** Another facility of this name in this town (letter case aside), other than `exceptId`. */
export async function facilityTaken(
  db: Queryable,
  name: string,
  town: string | null,
  exceptId?: string,
): Promise<boolean> {
  let query = db
    .selectFrom('health_facility')
    .select('id')
    .where(sql<boolean>`lower(name) = lower(${name}) AND lower(coalesce(town, '')) = lower(${town ?? ''})`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

export type FacilityRow = Omit<Facility, 'id' | 'isActive'>;

export async function insertFacility(db: Queryable, facility: FacilityRow, userId: string | null): Promise<string> {
  const row = await db
    .insertInto('health_facility')
    .values({ ...facility, created_by: userId, updated_by: userId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateFacility(
  db: Queryable,
  id: string,
  changes: Partial<Omit<Facility, 'id'>> & { userId: string | null },
): Promise<void> {
  const set = changed(changes, { name: 'name', kind: 'kind', town: 'town', phone: 'phone', isActive: 'is_active' });
  await db
    .updateTable('health_facility')
    .set({ ...set, updated_by: changes.userId })
    .where('id', '=', id)
    .execute();
}

// Prescribers

function prescriberQuery(db: Queryable) {
  return db
    .selectFrom('prescriber as p')
    .leftJoin('health_facility as f', 'f.id', 'p.facility_id')
    .select([
      'p.id',
      'p.full_name as fullName',
      sql<PrescriberProfession>`p.profession`.as('profession'),
      'p.licence_number as licenceNumber',
      sql<Prescriber['facility']>`CASE WHEN f.id IS NULL THEN NULL
        ELSE json_build_object('id', f.id, 'name', f.name, 'town', f.town) END`.as('facility'),
      'p.phone',
      'p.is_active as isActive',
    ]);
}

export async function findPrescriber(db: Queryable, id: string): Promise<Prescriber | undefined> {
  return prescriberQuery(db).where('p.id', '=', id).executeTakeFirst();
}

/**
 * Prescribers matching a query, a page at a time. Each word is found in the prescriber's name or licence number, or
 * in their facility's name or town (a pharmacist often remembers "the doctor at Bethel"). Names that start with the
 * first word come first, then by name.
 */
export async function findPrescribers(
  db: Queryable,
  query: PrescriberQuery,
): Promise<{ prescribers: Prescriber[]; total: number }> {
  const tokens = query.search ? searchTokens(query.search) : [];
  let filtered = prescriberQuery(db);
  for (const token of tokens) {
    const like = containing(token);
    filtered = filtered.where(sql<boolean>`(p.search_text LIKE ${like} OR coalesce(f.search_text, '') LIKE ${like})`);
  }
  if (query.status !== 'all') filtered = filtered.where('p.is_active', '=', query.status === 'active');
  const first = tokens[0];
  const ordered =
    first === undefined
      ? filtered
      : filtered.orderBy(
          sql`pms_search_key(p.full_name) LIKE ${`${escaped(first)}%`} OR p.search_text LIKE ${`% ${escaped(first)}%`}`,
          'desc',
        );
  const [prescribers, count] = await Promise.all([
    ordered
      .orderBy(sql`lower(p.full_name)`)
      .orderBy('p.id')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { prescribers, total: Number(count.total) };
}

/** The prescriber who has this licence number already, other than `exceptId`. */
export async function prescriberWithLicence(
  db: Queryable,
  licenceNumber: string,
  exceptId?: string,
): Promise<{ fullName: string } | undefined> {
  let query = db
    .selectFrom('prescriber')
    .select('full_name as fullName')
    .where(sql<boolean>`upper(licence_number) = upper(${licenceNumber})`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return query.executeTakeFirst();
}

export interface PrescriberRow {
  fullName: string;
  profession: PrescriberProfession;
  licenceNumber: string | null;
  facilityId: string | null;
  phone: string | null;
}

export async function insertPrescriber(
  db: Queryable,
  prescriber: PrescriberRow,
  userId: string | null,
): Promise<string> {
  const row = await db
    .insertInto('prescriber')
    .values({
      full_name: prescriber.fullName,
      profession: prescriber.profession,
      licence_number: prescriber.licenceNumber,
      facility_id: prescriber.facilityId,
      phone: prescriber.phone,
      created_by: userId,
      updated_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updatePrescriber(
  db: Queryable,
  id: string,
  changes: Partial<PrescriberRow & { isActive: boolean }> & { userId: string | null },
): Promise<void> {
  const set = changed(changes, {
    fullName: 'full_name',
    profession: 'profession',
    licenceNumber: 'licence_number',
    facilityId: 'facility_id',
    phone: 'phone',
    isActive: 'is_active',
  });
  await db
    .updateTable('prescriber')
    .set({ ...set, updated_by: changes.userId })
    .where('id', '=', id)
    .execute();
}
