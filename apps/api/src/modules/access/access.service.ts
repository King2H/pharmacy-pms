import {
  ADMINISTRATION_PERMISSIONS,
  isPermissionCode,
  PERMISSIONS,
  requiredQualifications,
  type CreateRoleRequest,
  type PermissionList,
  type Role,
  type UpdateRoleRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import {
  countAdministrators,
  findPermissionCodes,
  findRole,
  findRoles,
  insertRole,
  lockAccessChanges,
  replaceRolePermissions,
  roleCodeExists,
  updateRole as updateRoleRow,
  type RoleRow,
} from './access.repository.js';

function toRole(row: RoleRow): Role {
  return { ...row, permissions: row.permissions.filter(isPermissionCode) };
}

/** Use case: the permissions a role can grant, from the database (what the API checks), described by the registry. */
export async function listPermissions(db: Queryable): Promise<PermissionList> {
  const rows = await findPermissionCodes(db);
  return rows
    .filter((row) => isPermissionCode(row.code))
    .map(({ code }) => {
      const permissionCode = code as keyof typeof PERMISSIONS;
      const definition = PERMISSIONS[permissionCode];
      return {
        code: permissionCode,
        group: definition.group,
        description: definition.description,
        qualifications: [...requiredQualifications(permissionCode)],
      };
    });
}

export async function listRoles(db: Queryable): Promise<Role[]> {
  return (await findRoles(db)).map(toRole);
}

/**
 * Inside a transaction that changed roles, user roles or activation, after taking the access lock: refuses
 * (LAST_ADMINISTRATOR) when no active user could manage users and roles any more, so nobody could repair it.
 */
export async function assertAdministratorRemains(tx: Queryable): Promise<void> {
  if ((await countAdministrators(tx, ADMINISTRATION_PERMISSIONS)) === 0) {
    throw new AppError('LAST_ADMINISTRATOR', 'This change would leave nobody able to manage users and roles');
  }
}

/** Use case: a new role. The code is fixed once created; a duplicate answers ALREADY_EXISTS. */
export async function createRole(db: Queryable, actor: AuditActor, input: CreateRoleRequest): Promise<Role> {
  return withTransaction(db, async (tx) => {
    if (await roleCodeExists(tx, input.code)) {
      throw new AppError('ALREADY_EXISTS', `A role with code ${input.code} already exists`, { field: 'code' });
    }
    const roleId = await insertRole(tx, { ...input, createdBy: actor.userId as string });
    await replaceRolePermissions(tx, roleId, input.permissions);
    const role = toRole((await findRole(tx, roleId)) as RoleRow);
    await recordAuditEvent(tx, { actor, action: 'role.created', entityId: roleId, data: { role } });
    return role;
  });
}

/**
 * Use case: rename a role, change its permissions or (de)activate it. Roles are never deleted. Takes effect at
 * the next request of everyone holding it: permissions are read with the session on each request.
 */
export async function updateRole(
  db: Queryable,
  actor: AuditActor,
  roleId: string,
  input: UpdateRoleRequest,
): Promise<Role> {
  return withTransaction(db, async (tx) => {
    await lockAccessChanges(tx);
    const before = await findRole(tx, roleId);
    if (!before) throw new NotFoundError('No such role', { roleId });
    await updateRoleRow(tx, roleId, input);
    if (input.permissions) await replaceRolePermissions(tx, roleId, input.permissions);
    await assertAdministratorRemains(tx);
    const after = toRole((await findRole(tx, roleId)) as RoleRow);
    await recordAuditEvent(tx, {
      actor,
      action: 'role.updated',
      entityId: roleId,
      data: { code: after.code, before: toRole(before), after },
    });
    return after;
  });
}
