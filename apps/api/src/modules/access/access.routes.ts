import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { accessController, createRoleSchemas, updateRoleSchemas } from './access.controller.js';

export function accessRoutes(db: Queryable, guard: Guard): Router {
  const controller = accessController(db);
  return Router()
    .get('/permissions', guard(), authorize('roles.manage'), controller.permissions)
    .get('/roles', guard(), authorize('roles.manage'), controller.roles)
    .post('/roles', guard(), authorize('roles.manage'), validate(createRoleSchemas), controller.createRole)
    .patch('/roles/:id', guard(), authorize('roles.manage'), validate(updateRoleSchemas), controller.updateRole);
}
