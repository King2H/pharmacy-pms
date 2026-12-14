import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The permissions a user's active roles grant (before the qualification check), in no particular order. */
export async function findGrantedPermissions(db: Queryable, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('user_role')
    .innerJoin('role', 'role.id', 'user_role.role_id')
    .innerJoin('role_permission', 'role_permission.role_id', 'role.id')
    .select('role_permission.permission_code as code')
    .distinct()
    .where('user_role.user_id', '=', userId)
    .where('role.is_active', '=', true)
    .execute();
  return rows.map((r) => r.code);
}

export async function findPermissionCodes(db: Queryable): Promise<{ code: string; description: string }[]> {
  return db.selectFrom('permission').select(['code', 'description']).orderBy('code').execute();
}

export interface RoleRow {
  id: string;
  code: string;
  nameEn: string;
  nameAm: string;
  isActive: boolean;
  permissions: string[];
  adjustmentLimit: string | null;
  discountLimitPercent: string | null;
}

function roleQuery(db: Queryable) {
  return db.selectFrom('role').select([
    'role.id',
    'role.code',
    'role.name_en as nameEn',
    'role.name_am as nameAm',
    'role.is_active as isActive',
    'role.adjustment_limit as adjustmentLimit',
    'role.discount_limit_percent as discountLimitPercent',
    sql<string[]>`coalesce((SELECT array_agg(rp.permission_code ORDER BY rp.permission_code)
        FROM role_permission rp WHERE rp.role_id = role.id), '{}')`.as('permissions'),
  ]);
}

export async function findRoles(db: Queryable): Promise<RoleRow[]> {
  return roleQuery(db).orderBy('role.code').execute();
}

export async function findRole(db: Queryable, roleId: string): Promise<RoleRow | undefined> {
  return roleQuery(db).where('role.id', '=', roleId).executeTakeFirst();
}

export async function roleCodeExists(db: Queryable, code: string): Promise<boolean> {
  return (await db.selectFrom('role').select('id').where('code', '=', code).executeTakeFirst()) !== undefined;
}

export async function insertRole(
  db: Queryable,
  role: {
    code: string;
    nameEn: string;
    nameAm: string;
    adjustmentLimit: string | null;
    discountLimitPercent: string | null;
    createdBy: string;
  },
): Promise<string> {
  const row = await db
    .insertInto('role')
    .values({
      code: role.code,
      name_en: role.nameEn,
      name_am: role.nameAm,
      adjustment_limit: role.adjustmentLimit,
      discount_limit_percent: role.discountLimitPercent,
      created_by: role.createdBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateRole(
  db: Queryable,
  roleId: string,
  changes: {
    nameEn?: string;
    nameAm?: string;
    isActive?: boolean;
    adjustmentLimit?: string | null;
    discountLimitPercent?: string | null;
  },
): Promise<void> {
  const set = {
    ...(changes.adjustmentLimit !== undefined ? { adjustment_limit: changes.adjustmentLimit } : {}),
    ...(changes.discountLimitPercent !== undefined ? { discount_limit_percent: changes.discountLimitPercent } : {}),
    ...(changes.nameEn !== undefined ? { name_en: changes.nameEn } : {}),
    ...(changes.nameAm !== undefined ? { name_am: changes.nameAm } : {}),
    ...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
  };
  if (Object.keys(set).length === 0) return;
  await db.updateTable('role').set(set).where('id', '=', roleId).execute();
}

export async function replaceRolePermissions(db: Queryable, roleId: string, codes: readonly string[]): Promise<void> {
  await db.deleteFrom('role_permission').where('role_id', '=', roleId).execute();
  if (codes.length > 0) {
    await db
      .insertInto('role_permission')
      .values(codes.map((code) => ({ role_id: roleId, permission_code: code })))
      .execute();
  }
}

/** Of the given role ids, those that exist. */
export async function findExistingRoleIds(db: Queryable, roleIds: readonly string[]): Promise<string[]> {
  if (roleIds.length === 0) return [];
  const rows = await db.selectFrom('role').select('id').where('id', 'in', roleIds).execute();
  return rows.map((r) => r.id);
}

/**
 * Makes changes to who may do what (roles, a user's roles, activation) wait for each other until commit, so
 * two changes at once cannot each remove the other's last administrator. Cheaper and simpler than
 * SERIALIZABLE, which would answer one of them with a serialization failure.
 */
export async function lockAccessChanges(db: Queryable): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.access'))`.execute(db);
}

/** How many active users can manage both users and roles through their active roles. */
export async function countAdministrators(db: Queryable, permissions: readonly string[]): Promise<number> {
  const row = await db
    .selectFrom('app_user as u')
    .select(sql<number>`count(*)::int`.as('count'))
    .where('u.is_active', '=', true)
    .where((eb) =>
      eb(
        eb
          .selectFrom('user_role as ur')
          .innerJoin('role as r', 'r.id', 'ur.role_id')
          .innerJoin('role_permission as rp', 'rp.role_id', 'r.id')
          .select(sql<number>`count(DISTINCT rp.permission_code)::int`.as('n'))
          .whereRef('ur.user_id', '=', 'u.id')
          .where('r.is_active', '=', true)
          .where('rp.permission_code', 'in', permissions),
        '=',
        permissions.length,
      ),
    )
    .executeTakeFirstOrThrow();
  return row.count;
}

/**
 * The value of a stock adjustment the user may post alone (#65): the highest limit of their active roles that
 * grant `inventory.adjust`; null when one of them has no limit, undefined when none grants it.
 */
export async function findAdjustmentLimit(db: Queryable, userId: string): Promise<string | null | undefined> {
  const row = await db
    .selectFrom('user_role')
    .innerJoin('role', 'role.id', 'user_role.role_id')
    .innerJoin('role_permission', 'role_permission.role_id', 'role.id')
    .select([
      sql<number>`count(*)::int`.as('roles'),
      sql<boolean>`bool_or(role.adjustment_limit IS NULL)`.as('unlimited'),
      sql<string | null>`max(role.adjustment_limit)::text`.as('limit'),
    ])
    .where('user_role.user_id', '=', userId)
    .where('role.is_active', '=', true)
    .where('role_permission.permission_code', '=', 'inventory.adjust')
    .executeTakeFirstOrThrow();
  if (row.roles === 0) return undefined;
  return row.unlimited ? null : row.limit;
}

/**
 * The share of a line's price the user may take off at the counter alone (#89): the highest limit of their active
 * roles that grant `pos.discount`; null when one of them has no limit, undefined when none grants it.
 */
export async function findDiscountLimit(db: Queryable, userId: string): Promise<string | null | undefined> {
  const row = await db
    .selectFrom('user_role')
    .innerJoin('role', 'role.id', 'user_role.role_id')
    .innerJoin('role_permission', 'role_permission.role_id', 'role.id')
    .select([
      sql<number>`count(*)::int`.as('roles'),
      sql<boolean>`bool_or(role.discount_limit_percent IS NULL)`.as('unlimited'),
      sql<string | null>`max(role.discount_limit_percent)::text`.as('limit'),
    ])
    .where('user_role.user_id', '=', userId)
    .where('role.is_active', '=', true)
    .where('role_permission.permission_code', '=', 'pos.discount')
    .executeTakeFirstOrThrow();
  if (row.roles === 0) return undefined;
  return row.unlimited ? null : row.limit;
}
