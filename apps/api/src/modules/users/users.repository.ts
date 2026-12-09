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
