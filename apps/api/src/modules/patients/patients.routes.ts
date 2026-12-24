import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  addAllergySchemas,
  createPatientSchemas,
  getPatientSchemas,
  listPatientsSchemas,
  patientsController,
  removeAllergySchemas,
  setAllergyStatusSchemas,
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
    .patch('/patients/:id', guard(), manage, validate(updatePatientSchemas), patients.update)
    .post('/patients/:id/allergies', guard(), manage, validate(addAllergySchemas), patients.addAllergy)
    .post(
      '/patients/:id/allergies/:allergyId/remove',
      guard(),
      manage,
      validate(removeAllergySchemas),
      patients.removeAllergy,
    )
    .put('/patients/:id/allergy-status', guard(), manage, validate(setAllergyStatusSchemas), patients.setAllergyStatus);
}
