import {
  CreatePatientRequestSchema,
  IdParamsSchema,
  PatientQuerySchema,
  UpdatePatientRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createPatient, getPatient, listPatients, updatePatientEntry } from './patients.service.js';

export const listPatientsSchemas = { query: PatientQuerySchema };
export const getPatientSchemas = { params: IdParamsSchema };
export const createPatientSchemas = { body: CreatePatientRequestSchema };
export const updatePatientSchemas = { params: IdParamsSchema, body: UpdatePatientRequestSchema };

export function patientsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPatientsSchemas);
      res.json(await listPatients(db, auditActor(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getPatientSchemas);
      res.json(await getPatient(db, auditActor(req), params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPatientSchemas);
      res.status(201).json(await createPatient(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updatePatientSchemas);
      res.json(await updatePatientEntry(db, auditActor(req), params.id, body));
    },
  };
}
