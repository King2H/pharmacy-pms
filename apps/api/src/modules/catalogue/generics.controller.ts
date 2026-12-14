import {
  CreateGenericRequestSchema,
  IdParamsSchema,
  PickListQuerySchema,
  UpdateGenericRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createGeneric, listGenerics, updateGenericEntry } from './generics.service.js';

export const listGenericsSchemas = { query: PickListQuerySchema };
export const createGenericSchemas = { body: CreateGenericRequestSchema };
export const updateGenericSchemas = { params: IdParamsSchema, body: UpdateGenericRequestSchema };

export function genericsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listGenericsSchemas);
      res.json(await listGenerics(db, query));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createGenericSchemas);
      res.status(201).json(await createGeneric(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateGenericSchemas);
      res.json(await updateGenericEntry(db, auditActor(req), params.id, body));
    },
  };
}
