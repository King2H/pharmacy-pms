import { searchTokens } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export async function anyUserExists(db: Queryable): Promise<boolean> {
  return (await db.selectFrom('app_user').select('id').limit(1).executeTakeFirst()) !== undefined;
}

export async function insertUser(
  db: Queryable,
  user: {
    username: string;
    fullName: string;
    passwordHash: string;
    mustChangePassword: boolean;
    createdBy: string | null;
  },
): Promise<string> {
  const row = await db
    .insertInto('app_user')
    .values({
      username: user.username,
      full_name: user.fullName,
      password_hash: user.passwordHash,
      must_change_password: user.mustChangePassword,
      created_by: user.createdBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Lets a user work in every active branch; answers their codes. */
export async function grantAllActiveBranches(db: Queryable, userId: string): Promise<string[]> {
  const branches = await db.selectFrom('branch').select(['id', 'code']).where('is_active', '=', true).execute();
  if (branches.length > 0) {
    await db
      .insertInto('user_branch')
      .values(branches.map((b) => ({ user_id: userId, branch_id: b.id })))
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  return branches.map((b) => b.code).sort();
}

export interface UserRow {
  id: string;
  username: string;
  fullName: string;
  qualification: string;
  professionalLicenceNo: string | null;
  language: string;
  isActive: boolean;
  hasPin: boolean;
  mustChangePassword: boolean;
  lockedUntil: Date | null;
  roleIds: string[];
  branchIds: string[];
}

function userQuery(db: Queryable) {
  return db.selectFrom('app_user as u').select([
    'u.id',
    'u.username',
    'u.full_name as fullName',
    'u.qualification',
    'u.professional_licence_no as professionalLicenceNo',
    'u.language',
    'u.is_active as isActive',
    sql<boolean>`u.pin_hash IS NOT NULL`.as('hasPin'),
    'u.must_change_password as mustChangePassword',
    sql<Date | null>`CASE WHEN u.locked_until > now() THEN u.locked_until END`.as('lockedUntil'),
    sql<string[]>`coalesce((SELECT array_agg(ur.role_id ORDER BY ur.role_id)
        FROM user_role ur WHERE ur.user_id = u.id), '{}')`.as('roleIds'),
    sql<string[]>`coalesce((SELECT array_agg(ub.branch_id ORDER BY ub.branch_id)
        FROM user_branch ub WHERE ub.user_id = u.id), '{}')`.as('branchIds'),
  ]);
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Users by username. Every word of a search must appear in the username or full name, with Ethiopic homophones
 * alike (`pms_search_key`); an installation has tens of users, so the key is computed as the rows are read.
 */
export async function findUsers(db: Queryable, search?: string, limit?: number): Promise<UserRow[]> {
  let filtered = userQuery(db);
  for (const token of search ? searchTokens(search) : []) {
    filtered = filtered.where(sql<boolean>`pms_search_key(u.username || ' ' || u.full_name) LIKE ${containing(token)}`);
  }
  const ordered = filtered.orderBy('u.username');
  return (limit === undefined ? ordered : ordered.limit(limit)).execute();
}

export async function findUser(db: Queryable, userId: string): Promise<UserRow | undefined> {
  return userQuery(db).where('u.id', '=', userId).executeTakeFirst();
}

export async function usernameExists(db: Queryable, username: string): Promise<boolean> {
  return (
    (await db.selectFrom('app_user').select('id').where('username', '=', username).executeTakeFirst()) !== undefined
  );
}

export async function insertStaffUser(
  db: Queryable,
  user: {
    username: string;
    fullName: string;
    qualification: string;
    professionalLicenceNo: string | null;
    language: string;
    passwordHash: string;
    createdBy: string;
  },
): Promise<string> {
  const row = await db
    .insertInto('app_user')
    .values({
      username: user.username,
      full_name: user.fullName,
      qualification: user.qualification,
      professional_licence_no: user.professionalLicenceNo,
      language: user.language,
      password_hash: user.passwordHash,
      must_change_password: true,
      created_by: user.createdBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateUserRow(
  db: Queryable,
  userId: string,
  changes: {
    fullName?: string;
    qualification?: string;
    professionalLicenceNo?: string | null;
    language?: string;
    isActive?: boolean;
  },
): Promise<void> {
  const set = {
    ...(changes.fullName !== undefined ? { full_name: changes.fullName } : {}),
    ...(changes.qualification !== undefined ? { qualification: changes.qualification } : {}),
    ...(changes.professionalLicenceNo !== undefined ? { professional_licence_no: changes.professionalLicenceNo } : {}),
    ...(changes.language !== undefined ? { language: changes.language } : {}),
    ...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
  };
  if (Object.keys(set).length === 0) return;
  await db.updateTable('app_user').set(set).where('id', '=', userId).execute();
}

/** A new one-time password: must be changed at the next sign-in; clears a lockout. */
export async function resetUserPassword(db: Queryable, userId: string, passwordHash: string): Promise<void> {
  await db
    .updateTable('app_user')
    .set({
      password_hash: passwordHash,
      must_change_password: true,
      password_changed_at: sql`now()`,
      failed_attempts: 0,
      locked_until: null,
    })
    .where('id', '=', userId)
    .execute();
}

export async function replaceUserRoles(db: Queryable, userId: string, roleIds: readonly string[]): Promise<void> {
  await db.deleteFrom('user_role').where('user_id', '=', userId).execute();
  if (roleIds.length > 0) {
    await db
      .insertInto('user_role')
      .values(roleIds.map((roleId) => ({ user_id: userId, role_id: roleId })))
      .execute();
  }
}

export async function replaceUserBranches(db: Queryable, userId: string, branchIds: readonly string[]): Promise<void> {
  await db.deleteFrom('user_branch').where('user_id', '=', userId).execute();
  if (branchIds.length > 0) {
    await db
      .insertInto('user_branch')
      .values(branchIds.map((branchId) => ({ user_id: userId, branch_id: branchId })))
      .execute();
  }
}

/** Of the given branch ids, those of active branches. */
export async function findActiveBranchIds(db: Queryable, branchIds: readonly string[]): Promise<string[]> {
  if (branchIds.length === 0) return [];
  const rows = await db
    .selectFrom('branch')
    .select('id')
    .where('id', 'in', branchIds)
    .where('is_active', '=', true)
    .execute();
  return rows.map((r) => r.id);
}

/** Assigns a role by its code (the seeded roles' codes are stable). */
export async function grantRoleByCode(db: Queryable, userId: string, roleCode: string): Promise<void> {
  await db
    .insertInto('user_role')
    .columns(['user_id', 'role_id'])
    .expression((eb) =>
      eb
        .selectFrom('role')
        .select([eb.val(userId).as('user_id'), 'id as role_id'])
        .where('code', '=', roleCode),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
}
