import { CreateUserRequestSchema, IdParamsSchema, UpdateUserRequestSchema, UserQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createUser, listUsers, resetPassword, resetTwoStep, updateUser } from './users.service.js';

export const listUsersSchemas = { query: UserQuerySchema };
export const createUserSchemas = { body: CreateUserRequestSchema };
export const updateUserSchemas = { params: IdParamsSchema, body: UpdateUserRequestSchema };
export const userIdSchemas = { params: IdParamsSchema };

export function usersController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listUsersSchemas);
      res.json(await listUsers(db, query));
    },

    // Answers carrying a one-time password are never cached.
    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createUserSchemas);
      res
        .status(201)
        .set('Cache-Control', 'no-store')
        .json(await createUser(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateUserSchemas);
      res.json(await updateUser(db, auditActor(req), params.id, body));
    },

    async resetPassword(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, userIdSchemas);
      res.set('Cache-Control', 'no-store').json(await resetPassword(db, auditActor(req), params.id));
    },

    async resetTwoStep(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, userIdSchemas);
      res.json(await resetTwoStep(db, auditActor(req), params.id));
    },
  };
}
