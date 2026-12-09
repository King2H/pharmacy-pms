import type { CreateUserRequest, Qualification, TemporaryPasswordResponse, UpdateUserRequest, User } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { generateTemporaryPassword, hashSecret } from '../../lib/password.js';
import { findExistingRoleIds, lockAccessChanges } from '../access/access.repository.js';
import { assertAdministratorRemains } from '../access/access.service.js';
import { recordAuditEvent, SYSTEM_ACTOR, type AuditActor } from '../audit/audit.service.js';
import { endSessionsOfUser } from '../auth/auth.repository.js';
import { getSetupStatus } from '../organization/organization.service.js';
import { checkAllFound, checkLicence } from './users.policy.js';
import {
  anyUserExists,
  findActiveBranchIds,
  findUser,
  findUsers,
  grantAllActiveBranches,
  grantRoleByCode,
  insertStaffUser,
  insertUser,
  replaceUserBranches,
  replaceUserRoles,
  resetUserPassword,
  updateUserRow,
  usernameExists,
  type UserRow,
} from './users.repository.js';

export interface FirstAdministrator {
  userId: string;
  username: string;
  /** Shown once to whoever runs the command; only its hash is stored. Must be changed at first sign-in. */
  temporaryPassword: string;
  branchCodes: string[];
}

/**
 * Use case: the installation's first user, created from the command line during setup (#18). There is no
 * default password: a one-time password is generated and must be changed at the first sign-in. Refused once
 * any user exists; later users are created by an administrator. It gets the
 * Administrator role (#19).
 */
export async function createFirstAdministrator(
  db: Queryable,
  input: { username: string; fullName: string },
): Promise<FirstAdministrator> {
  if (!(await getSetupStatus(db)).configured) {
    throw new NotFoundError('Set up the installation first (npm run setup)');
  }
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);
  // Serializable: two runs at once cannot both see "no users yet".
  return withTransaction(
    db,
    async (tx) => {
      if (await anyUserExists(tx)) throw new AppError('ALREADY_SET_UP', 'The first administrator already exists');
      const userId = await insertUser(tx, {
        username: input.username,
        fullName: input.fullName,
        passwordHash,
        mustChangePassword: true,
        createdBy: null,
      });
      const branchCodes = await grantAllActiveBranches(tx, userId);
      await grantRoleByCode(tx, userId, 'administrator');
      await recordAuditEvent(tx, {
        actor: SYSTEM_ACTOR,
        action: 'user.created',
        entityId: userId,
        data: { username: input.username, firstAdministrator: true, roles: ['administrator'] },
      });
      return { userId, username: input.username, temporaryPassword, branchCodes };
    },
    { isolationLevel: 'serializable' },
  );
}

function toUser(row: UserRow): User {
  return {
    ...row,
    qualification: row.qualification as Qualification,
    language: row.language as User['language'],
    lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
  };
}

/** The fields a change names, as they stand in `row` (for the audit trail's before and after). */
function changedFields(row: UserRow, input: UpdateUserRequest): Record<string, unknown> {
  return Object.fromEntries(Object.keys(input).map((key) => [key, row[key as keyof UserRow]]));
}

async function loadUser(db: Queryable, userId: string): Promise<UserRow> {
  const row = await findUser(db, userId);
  if (!row) throw new NotFoundError('No such user', { userId });
  return row;
}

async function checkReferences(tx: Queryable, input: { roleIds?: string[]; branchIds?: string[] }): Promise<void> {
  if (input.roleIds) checkAllFound('roleIds', input.roleIds, await findExistingRoleIds(tx, input.roleIds));
  if (input.branchIds) checkAllFound('branchIds', input.branchIds, await findActiveBranchIds(tx, input.branchIds));
}

export async function listUsers(db: Queryable): Promise<User[]> {
  return (await findUsers(db)).map(toUser);
}

/**
 * Use case: an administrator adds a user, with roles and branches. There is no default password: a one-time
 * password is generated, shown once to hand over in person, and must be changed at the first sign-in.
 */
export async function createUser(
  db: Queryable,
  actor: AuditActor,
  input: CreateUserRequest,
): Promise<TemporaryPasswordResponse> {
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);
  const userId = await withTransaction(db, async (tx) => {
    if (await usernameExists(tx, input.username)) {
      throw new AppError('ALREADY_EXISTS', `The username ${input.username} is taken`, { field: 'username' });
    }
    await checkReferences(tx, input);
    const id = await insertStaffUser(tx, {
      ...input,
      professionalLicenceNo: input.qualification === 'none' ? null : (input.professionalLicenceNo ?? null),
      passwordHash,
      createdBy: actor.userId as string,
    });
    await replaceUserRoles(tx, id, input.roleIds);
    await replaceUserBranches(tx, id, input.branchIds);
    await recordAuditEvent(tx, {
      actor,
      action: 'user.created',
      entityId: id,
      data: {
        username: input.username,
        qualification: input.qualification,
        roleIds: input.roleIds,
        branchIds: input.branchIds,
      },
    });
    return id;
  });
  return { user: toUser(await loadUser(db, userId)), temporaryPassword };
}

/**
 * Use case: change a user's details, roles, branches or activation. Roles and qualification take effect at
 * the user's next request. Deactivating ends all their sessions; removing a branch ends their sessions there.
 * Refused when no active administrator would remain (LAST_ADMINISTRATOR).
 */
export async function updateUser(
  db: Queryable,
  actor: AuditActor,
  userId: string,
  input: UpdateUserRequest,
): Promise<User> {
  return withTransaction(db, async (tx) => {
    await lockAccessChanges(tx);
    const current = await loadUser(tx, userId);
    checkLicence(
      input.qualification ?? (current.qualification as Qualification),
      input.professionalLicenceNo !== undefined ? input.professionalLicenceNo : current.professionalLicenceNo,
    );
    await checkReferences(tx, input);
    await updateUserRow(tx, userId, input);
    if (input.roleIds) await replaceUserRoles(tx, userId, input.roleIds);
    if (input.branchIds) await replaceUserBranches(tx, userId, input.branchIds);
    if (input.isActive === false) await endSessionsOfUser(tx, userId, 'deactivated');
    else if (input.branchIds) await endSessionsOfUser(tx, userId, 'access_changed', input.branchIds);
    await assertAdministratorRemains(tx);
    const after = await loadUser(tx, userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'user.updated',
      entityId: userId,
      data: { username: current.username, before: changedFields(current, input), after: changedFields(after, input) },
    });
    return toUser(after);
  });
}

/**
 * Use case: a user forgot their password. A new one-time password replaces it; the lockout is cleared and the
 * user's sessions end. The PIN is kept.
 */
export async function resetPassword(
  db: Queryable,
  actor: AuditActor,
  userId: string,
): Promise<TemporaryPasswordResponse> {
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);
  const user = await withTransaction(db, async (tx) => {
    await loadUser(tx, userId);
    await resetUserPassword(tx, userId, passwordHash);
    await endSessionsOfUser(tx, userId, 'password_changed');
    const user = await loadUser(tx, userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'user.password_reset',
      entityId: userId,
      data: { username: user.username },
    });
    return user;
  });
  return { user: toUser(user), temporaryPassword };
}
