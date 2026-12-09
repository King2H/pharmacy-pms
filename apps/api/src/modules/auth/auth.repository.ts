import { sql } from 'kysely';
import type { Qualification } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

export interface UserForSignIn {
  id: string;
  passwordHash: string;
  pinHash: string | null;
  isActive: boolean;
  /** Seconds until a lockout ends; 0 when the account is not locked. */
  lockedForSeconds: number;
}

export async function findUserForSignIn(db: Queryable, username: string): Promise<UserForSignIn | undefined> {
  return db
    .selectFrom('app_user')
    .select([
      'id',
      'password_hash as passwordHash',
      'pin_hash as pinHash',
      'is_active as isActive',
      sql<number>`greatest(0, ceil(extract(epoch FROM locked_until - now())))::int`.as('lockedForSeconds'),
    ])
    .where('username', '=', username)
    .executeTakeFirst();
}

/**
 * Counts a wrong password or PIN. At `maxFailures` in a row the account locks for `lockMinutes` and the count
 * starts again. One statement, so simultaneous failures are all counted.
 */
export async function recordSignInFailure(
  db: Queryable,
  userId: string,
  lockout: { maxFailures: number; lockMinutes: number },
): Promise<void> {
  await db
    .updateTable('app_user')
    .set({
      failed_attempts: sql`CASE WHEN failed_attempts + 1 >= ${lockout.maxFailures} THEN 0 ELSE failed_attempts + 1 END`,
      locked_until: sql`CASE WHEN failed_attempts + 1 >= ${lockout.maxFailures}
                        THEN now() + make_interval(mins => ${lockout.lockMinutes}) ELSE locked_until END`,
    })
    .where('id', '=', userId)
    .execute();
}

export async function recordSignInSuccess(db: Queryable, userId: string): Promise<void> {
  await db.updateTable('app_user').set({ failed_attempts: 0, locked_until: null }).where('id', '=', userId).execute();
}

export interface BranchSummary {
  id: string;
  code: string;
  nameEn: string;
  nameAm: string;
}

/** The active branches a user works in, by code. */
export async function findUserBranches(db: Queryable, userId: string): Promise<BranchSummary[]> {
  return db
    .selectFrom('user_branch')
    .innerJoin('branch', 'branch.id', 'user_branch.branch_id')
    .select(['branch.id', 'branch.code', 'branch.name_en as nameEn', 'branch.name_am as nameAm'])
    .where('user_branch.user_id', '=', userId)
    .where('branch.is_active', '=', true)
    .orderBy('branch.code')
    .execute();
}

export async function insertSession(
  db: Queryable,
  session: {
    tokenHash: Buffer;
    csrfToken: string;
    userId: string;
    branchId: string;
    absoluteTimeoutHours: number;
    ip: string | null;
    userAgent: string | null;
  },
): Promise<void> {
  await db
    .insertInto('session')
    .values({
      token_hash: session.tokenHash,
      csrf_token: session.csrfToken,
      user_id: session.userId,
      branch_id: session.branchId,
      expires_at: sql`now() + make_interval(hours => ${session.absoluteTimeoutHours})`,
      ip: session.ip,
      user_agent: session.userAgent,
    })
    .execute();
}

export interface SessionRow {
  id: string;
  csrfToken: string;
  lastSeenAt: Date;
  expiresAt: Date;
  endedAt: Date | null;
  /** The database's clock, read in the same statement. */
  now: Date;
  user: {
    id: string;
    username: string;
    fullName: string;
    qualification: Qualification;
    language: 'am' | 'en';
    calendar: 'ethiopian' | 'gregorian';
    hasPin: boolean;
    mustChangePassword: boolean;
    isActive: boolean;
  };
  branch: BranchSummary;
}

export async function findSessionByTokenHash(db: Queryable, tokenHash: Buffer): Promise<SessionRow | undefined> {
  const row = await db
    .selectFrom('session')
    .innerJoin('app_user as u', 'u.id', 'session.user_id')
    .innerJoin('branch as b', 'b.id', 'session.branch_id')
    .select([
      'session.id',
      'session.csrf_token as csrfToken',
      'session.last_seen_at as lastSeenAt',
      'session.expires_at as expiresAt',
      'session.ended_at as endedAt',
      sql<Date>`now()`.as('now'),
      'u.id as userId',
      'u.username',
      'u.full_name as fullName',
      'u.qualification',
      'u.language',
      'u.calendar',
      sql<boolean>`u.pin_hash IS NOT NULL`.as('hasPin'),
      'u.must_change_password as mustChangePassword',
      'u.is_active as isActive',
      'b.id as branchId',
      'b.code as branchCode',
      'b.name_en as branchNameEn',
      'b.name_am as branchNameAm',
    ])
    .where('session.token_hash', '=', tokenHash)
    .executeTakeFirst();
  if (!row) return undefined;
  return {
    id: row.id,
    csrfToken: row.csrfToken,
    lastSeenAt: row.lastSeenAt,
    expiresAt: row.expiresAt,
    endedAt: row.endedAt,
    now: row.now,
    user: {
      id: row.userId,
      username: row.username,
      fullName: row.fullName,
      qualification: row.qualification as Qualification,
      language: row.language as 'am' | 'en',
      calendar: row.calendar as 'ethiopian' | 'gregorian',
      hasPin: row.hasPin,
      mustChangePassword: row.mustChangePassword,
      isActive: row.isActive,
    },
    branch: { id: row.branchId, code: row.branchCode, nameEn: row.branchNameEn, nameAm: row.branchNameAm },
  };
}

export async function touchSession(db: Queryable, sessionId: string): Promise<void> {
  await db
    .updateTable('session')
    .set({ last_seen_at: sql`now()` })
    .where('id', '=', sessionId)
    .where('ended_at', 'is', null)
    .execute();
}

export type EndReason = 'logout' | 'switched' | 'expired' | 'password_changed' | 'deactivated' | 'access_changed';

export async function endSession(db: Queryable, sessionId: string, reason: EndReason): Promise<void> {
  await db
    .updateTable('session')
    .set({ ended_at: sql`now()`, ended_reason: reason })
    .where('id', '=', sessionId)
    .where('ended_at', 'is', null)
    .execute();
}

/** Ends every open session of a user except one (the one changing the password). */
export async function endOtherSessions(
  db: Queryable,
  userId: string,
  keepSessionId: string,
  reason: EndReason,
): Promise<void> {
  await db
    .updateTable('session')
    .set({ ended_at: sql`now()`, ended_reason: reason })
    .where('user_id', '=', userId)
    .where('id', '!=', keepSessionId)
    .where('ended_at', 'is', null)
    .execute();
}

export async function findPasswordHash(db: Queryable, userId: string): Promise<string> {
  const row = await db
    .selectFrom('app_user')
    .select('password_hash')
    .where('id', '=', userId)
    .executeTakeFirstOrThrow();
  return row.password_hash;
}

export async function updatePassword(db: Queryable, userId: string, passwordHash: string): Promise<void> {
  await db
    .updateTable('app_user')
    .set({ password_hash: passwordHash, must_change_password: false, password_changed_at: sql`now()` })
    .where('id', '=', userId)
    .execute();
}

export async function updatePin(db: Queryable, userId: string, pinHash: string): Promise<void> {
  await db.updateTable('app_user').set({ pin_hash: pinHash }).where('id', '=', userId).execute();
}

/**
 * Ends a user's open sessions after an administrator changed their access: all of them, or with
 * `keepBranchIds` only those at a branch not in the list.
 */
export async function endSessionsOfUser(
  db: Queryable,
  userId: string,
  reason: EndReason,
  keepBranchIds?: readonly string[],
): Promise<void> {
  let query = db
    .updateTable('session')
    .set({ ended_at: sql`now()`, ended_reason: reason })
    .where('user_id', '=', userId)
    .where('ended_at', 'is', null);
  if (keepBranchIds && keepBranchIds.length > 0) query = query.where('branch_id', 'not in', keepBranchIds);
  await query.execute();
}

export async function updatePreferences(
  db: Queryable,
  userId: string,
  preferences: { language?: 'am' | 'en'; calendar?: 'ethiopian' | 'gregorian' },
): Promise<void> {
  await db.updateTable('app_user').set(preferences).where('id', '=', userId).execute();
}
