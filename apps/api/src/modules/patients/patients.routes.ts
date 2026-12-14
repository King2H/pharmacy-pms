import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createPatientSchemas,
  getPatientSchemas,
  listPatientsSchemas,
  patientsController,
  updatePatientSchemas,
} from './patients.controller.js';

/** Patients: an auditor sees them; the counter's clinical staff (pharmacist, druggist) also register them. */
export function patientsRoutes(db: Queryable, guard: Guard): Router {
  const patients = patientsController(db);
  const read = authorize('patients.view', 'patients.manage');
  const manage = authorize('patients.manage');
  return Router()
    .get('/patients', guard(), read, validate(listPatientsSchemas), patients.list)
    .get('/patients/:id', guard(), read, validate(getPatientSchemas), patients.get)
    .post('/patients', guard(), manage, validate(createPatientSchemas), patients.create)
    .patch('/patients/:id', guard(), manage, validate(updatePatientSchemas), patients.update);
}
