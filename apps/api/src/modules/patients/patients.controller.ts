import {
  AddPatientAllergyRequestSchema,
  CreatePatientRequestSchema,
  IdParamsSchema,
  PatientAllergyParamsSchema,
  RemovePatientAllergyRequestSchema,
  SetAllergyStatusRequestSchema,
  PatientQuerySchema,
  UpdatePatientRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { addAllergy, confirmNoKnownAllergies, removeAllergy } from './allergies.service.js';
import { createPatient, getPatient, listPatients, updatePatientEntry } from './patients.service.js';

export const listPatientsSchemas = { query: PatientQuerySchema };
export const getPatientSchemas = { params: IdParamsSchema };
export const createPatientSchemas = { body: CreatePatientRequestSchema };
export const updatePatientSchemas = { params: IdParamsSchema, body: UpdatePatientRequestSchema };
export const addAllergySchemas = { params: IdParamsSchema, body: AddPatientAllergyRequestSchema };
export const removeAllergySchemas = { params: PatientAllergyParamsSchema, body: RemovePatientAllergyRequestSchema };
export const setAllergyStatusSchemas = { params: IdParamsSchema, body: SetAllergyStatusRequestSchema };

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

    async addAllergy(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, addAllergySchemas);
      res.status(201).json(await addAllergy(db, auditActor(req), params.id, body));
    },

    async removeAllergy(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, removeAllergySchemas);
      res.json(await removeAllergy(db, auditActor(req), params.id, params.allergyId, body));
    },

    async setAllergyStatus(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, setAllergyStatusSchemas);
      res.json(await confirmNoKnownAllergies(db, auditActor(req), params.id));
    },
  };
}
