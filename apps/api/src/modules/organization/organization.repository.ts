import { sql } from 'kysely';
import type { BranchInput, LocationKind, OrganizationInput, TaxRegime } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import type { NewLocation } from './organization.policy.js';

export interface BranchRow {
  id: string;
  code: string;
  timeZone: string;
}

export interface LocationRow {
  id: string;
  nameEn: string;
  kind: LocationKind;
  isDefault: boolean;
}

export async function organizationExists(db: Queryable): Promise<boolean> {
  const row = await db.selectFrom('organization').select('id').executeTakeFirst();
  return row !== undefined;
}

/** Inserts the installation's one organization; null if it already has one (also when another setup won a race). */
export async function insertOrganization(db: Queryable, input: OrganizationInput): Promise<string | null> {
  const row = await db
    .insertInto('organization')
    .values({
      name_en: input.nameEn,
      name_am: input.nameAm,
      tin: input.tin ?? null,
      licence_no: input.licenceNo ?? null,
      licence_type: input.licenceType,
      licence_expiry: input.licenceExpiry ?? null,
      phone: input.phone ?? null,
      address: input.address ?? null,
    })
    .onConflict((oc) => oc.column('singleton').doNothing())
    .returning('id')
    .executeTakeFirst();
  return row?.id ?? null;
}

export async function insertBranch(db: Queryable, input: BranchInput): Promise<BranchRow> {
  return db
    .insertInto('branch')
    .values({
      code: input.code,
      name_en: input.nameEn,
      name_am: input.nameAm,
      phone: input.phone ?? null,
      address: input.address ?? null,
      time_zone: input.timeZone,
    })
    .returning(['id', 'code', 'time_zone as timeZone'])
    .executeTakeFirstOrThrow();
}

export async function insertLocations(
  db: Queryable,
  branchId: string,
  locations: readonly NewLocation[],
): Promise<LocationRow[]> {
  const rows = await db
    .insertInto('location')
    .values(
      locations.map((l) => ({
        branch_id: branchId,
        name_en: l.nameEn,
        name_am: l.nameAm,
        kind: l.kind,
        is_default: l.isDefault,
      })),
    )
    .returning(['id', 'name_en as nameEn', 'kind', 'is_default as isDefault'])
    .execute();
  return rows.map((r) => ({ ...r, kind: r.kind as LocationKind }));
}

export async function findBranch(db: Queryable, branchId: string): Promise<BranchRow | undefined> {
  return db
    .selectFrom('branch')
    .select(['id', 'code', 'time_zone as timeZone'])
    .where('id', '=', branchId)
    .executeTakeFirst();
}

/** The branches that are open, for background jobs that work branch by branch. */
export async function findActiveBranches(db: Queryable): Promise<BranchRow[]> {
  return db
    .selectFrom('branch')
    .select(['id', 'code', 'time_zone as timeZone'])
    .where('is_active', '=', true)
    .orderBy('code')
    .execute();
}

export interface BranchLocation {
  id: string;
  nameEn: string;
  nameAm: string;
  kind: LocationKind;
  isDefault: boolean;
  isActive: boolean;
}

/** A branch's stock locations, the default of each kind first. */
export async function findBranchLocations(db: Queryable, branchId: string): Promise<BranchLocation[]> {
  const rows = await db
    .selectFrom('location')
    .select([
      'id',
      'name_en as nameEn',
      'name_am as nameAm',
      'kind',
      'is_default as isDefault',
      'is_active as isActive',
    ])
    .where('branch_id', '=', branchId)
    .orderBy('kind')
    .orderBy('is_default', 'desc')
    .orderBy('name_en')
    .execute();
  return rows.map((row) => ({ ...row, kind: row.kind as LocationKind }));
}

export interface Letterhead {
  branch: { id: string; code: string; nameEn: string; nameAm: string; phone: string | null; address: string | null };
  buyer: { nameEn: string; nameAm: string; tin: string | null; licenceNo: string | null };
}

/** The pharmacy and branch as a printed document names them. */
export async function findLetterhead(db: Queryable, branchId: string): Promise<Letterhead | undefined> {
  const row = await db
    .selectFrom('branch as b')
    .crossJoin('organization as o')
    .select([
      'b.id',
      'b.code',
      'b.name_en as branchNameEn',
      'b.name_am as branchNameAm',
      'b.phone',
      'b.address',
      'o.name_en as nameEn',
      'o.name_am as nameAm',
      'o.tin',
      'o.licence_no as licenceNo',
    ])
    .where('b.id', '=', branchId)
    .executeTakeFirst();
  if (!row) return undefined;
  return {
    branch: {
      id: row.id,
      code: row.code,
      nameEn: row.branchNameEn,
      nameAm: row.branchNameAm,
      phone: row.phone,
      address: row.address,
    },
    buyer: { nameEn: row.nameEn, nameAm: row.nameAm, tin: row.tin, licenceNo: row.licenceNo },
  };
}

/**
 * The regime chosen at setup (#129): in force from before any document. Later changes are the tax module's, from a
 * date and with an approval.
 */
export async function insertFirstTaxRegime(db: Queryable, regime: TaxRegime, from: string): Promise<void> {
  await db.insertInto('tax_regime').values({ effective_from: from, regime, reason: 'Chosen at setup' }).execute();
}

/**
 * Posting and closing a branch's business day exclude each other until the transaction ends (#94): posting holds
 * the lock shared, a day close alone, so nothing is dated into a day while it is being closed.
 */
export async function holdBusinessDay(db: Queryable, branchId: string, mode: 'post' | 'close'): Promise<void> {
  await (
    mode === 'close'
      ? sql`SELECT pg_advisory_xact_lock(hashtext('pms.business_day'), hashtext(${branchId}))`
      : sql`SELECT pg_advisory_xact_lock_shared(hashtext('pms.business_day'), hashtext(${branchId}))`
  ).execute(db);
}

/** The branch's latest closed business day: it and every day before it are locked. */
export async function findClosedThrough(db: Queryable, branchId: string): Promise<string | null> {
  const row = await db
    .selectFrom('day_close')
    .select(sql<string | null>`to_json(max(business_date))#>>'{}'`.as('closedThrough'))
    .where('branch_id', '=', branchId)
    .executeTakeFirstOrThrow();
  return row.closedThrough;
}
