import {
  CreateFacilityRequestSchema,
  CreatePrescriberRequestSchema,
  FacilityQuerySchema,
  IdParamsSchema,
  PrescriberQuerySchema,
  UpdateFacilityRequestSchema,
  UpdatePrescriberRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  createFacility,
  createPrescriber,
  getFacility,
  getPrescriber,
  listFacilities,
  listPrescribers,
  updateFacilityEntry,
  updatePrescriberEntry,
} from './prescribers.service.js';

export const listFacilitiesSchemas = { query: FacilityQuerySchema };
export const getFacilitySchemas = { params: IdParamsSchema };
export const createFacilitySchemas = { body: CreateFacilityRequestSchema };
export const updateFacilitySchemas = { params: IdParamsSchema, body: UpdateFacilityRequestSchema };
export const listPrescribersSchemas = { query: PrescriberQuerySchema };
export const getPrescriberSchemas = { params: IdParamsSchema };
export const createPrescriberSchemas = { body: CreatePrescriberRequestSchema };
export const updatePrescriberSchemas = { params: IdParamsSchema, body: UpdatePrescriberRequestSchema };

export function prescribersController(db: Queryable) {
  return {
    async listFacilities(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listFacilitiesSchemas);
      res.json(await listFacilities(db, query));
    },
    async getFacility(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getFacilitySchemas);
      res.json(await getFacility(db, params.id));
    },
    async createFacility(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createFacilitySchemas);
      res.status(201).json(await createFacility(db, auditActor(req), body));
    },
    async updateFacility(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateFacilitySchemas);
      res.json(await updateFacilityEntry(db, auditActor(req), params.id, body));
    },
    async listPrescribers(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPrescribersSchemas);
      res.json(await listPrescribers(db, query));
    },
    async getPrescriber(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getPrescriberSchemas);
      res.json(await getPrescriber(db, params.id));
    },
    async createPrescriber(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPrescriberSchemas);
      res.status(201).json(await createPrescriber(db, auditActor(req), body));
    },
    async updatePrescriber(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updatePrescriberSchemas);
      res.json(await updatePrescriberEntry(db, auditActor(req), params.id, body));
    },
  };
}
