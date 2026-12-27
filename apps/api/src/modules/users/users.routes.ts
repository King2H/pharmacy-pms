import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createUserSchemas,
  listUsersSchemas,
  updateUserSchemas,
  userIdSchemas,
  usersController,
} from './users.controller.js';

export function usersRoutes(db: Queryable, guard: Guard): Router {
  const controller = usersController(db);
  return Router()
    .get('/users', guard(), authorize('users.manage'), validate(listUsersSchemas), controller.list)
    .post('/users', guard(), authorize('users.manage'), validate(createUserSchemas), controller.create)
    .patch('/users/:id', guard(), authorize('users.manage'), validate(updateUserSchemas), controller.update)
    .post(
      '/users/:id/reset-password',
      guard(),
      authorize('users.manage'),
      validate(userIdSchemas),
      controller.resetPassword,
    )
    .post(
      '/users/:id/two-step/reset',
      guard(),
      authorize('users.manage'),
      validate(userIdSchemas),
      controller.resetTwoStep,
    );
}
