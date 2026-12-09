import { CreateRoleRequestSchema, IdParamsSchema, UpdateRoleRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createRole, listPermissions, listRoles, updateRole } from './access.service.js';

export const createRoleSchemas = { body: CreateRoleRequestSchema };
export const updateRoleSchemas = { params: IdParamsSchema, body: UpdateRoleRequestSchema };

export function accessController(db: Queryable) {
  return {
    async permissions(_req: Request, res: Response): Promise<void> {
      res.json(await listPermissions(db));
    },

    async roles(_req: Request, res: Response): Promise<void> {
      res.json(await listRoles(db));
    },

    async createRole(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createRoleSchemas);
      res.status(201).json(await createRole(db, auditActor(req), body));
    },

    async updateRole(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateRoleSchemas);
      res.json(await updateRole(db, auditActor(req), params.id, body));
    },
  };
}
