import {
  CreateReferenceEntryRequestSchema,
  ReferenceEntryParamsSchema,
  ReferenceKindParamsSchema,
  UpdateReferenceEntryRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createReferenceEntry, listReferenceEntries, updateReferenceEntry } from './reference.service.js';

export const listReferenceSchemas = { params: ReferenceKindParamsSchema };
export const createReferenceSchemas = { params: ReferenceKindParamsSchema, body: CreateReferenceEntryRequestSchema };
export const updateReferenceSchemas = { params: ReferenceEntryParamsSchema, body: UpdateReferenceEntryRequestSchema };

export function referenceController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, listReferenceSchemas);
      res.json(await listReferenceEntries(db, params.kind));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, createReferenceSchemas);
      res.status(201).json(await createReferenceEntry(db, auditActor(req), params.kind, body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateReferenceSchemas);
      res.json(await updateReferenceEntry(db, auditActor(req), params.kind, params.id, body));
    },
  };
}
