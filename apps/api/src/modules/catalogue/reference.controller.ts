import {
  CreateReferenceEntryRequestSchema,
  PickListQuerySchema,
  ReferenceEntryParamsSchema,
  ReferenceKindParamsSchema,
  UpdateReferenceEntryRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  createReferenceEntry,
  getReferenceEntry,
  listReferenceEntries,
  updateReferenceEntry,
} from './reference.service.js';

export const listReferenceSchemas = { params: ReferenceKindParamsSchema, query: PickListQuerySchema };
export const getReferenceSchemas = { params: ReferenceEntryParamsSchema };
export const createReferenceSchemas = { params: ReferenceKindParamsSchema, body: CreateReferenceEntryRequestSchema };
export const updateReferenceSchemas = { params: ReferenceEntryParamsSchema, body: UpdateReferenceEntryRequestSchema };

export function referenceController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, listReferenceSchemas);
      res.json(await listReferenceEntries(db, params.kind, query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getReferenceSchemas);
      res.json(await getReferenceEntry(db, params.kind, params.id));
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
