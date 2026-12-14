import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createFacilitySchemas,
  createPrescriberSchemas,
  getFacilitySchemas,
  getPrescriberSchemas,
  listFacilitiesSchemas,
  listPrescribersSchemas,
  prescribersController,
  updateFacilitySchemas,
  updatePrescriberSchemas,
} from './prescribers.controller.js';

/** Prescribers and health facilities: read with patients, kept by the counter's clinical staff. */
export function prescribersRoutes(db: Queryable, guard: Guard): Router {
  const c = prescribersController(db);
  const read = authorize('patients.view', 'patients.manage');
  const manage = authorize('patients.manage');
  return Router()
    .get('/facilities', guard(), read, validate(listFacilitiesSchemas), c.listFacilities)
    .get('/facilities/:id', guard(), read, validate(getFacilitySchemas), c.getFacility)
    .post('/facilities', guard(), manage, validate(createFacilitySchemas), c.createFacility)
    .patch('/facilities/:id', guard(), manage, validate(updateFacilitySchemas), c.updateFacility)
    .get('/prescribers', guard(), read, validate(listPrescribersSchemas), c.listPrescribers)
    .get('/prescribers/:id', guard(), read, validate(getPrescriberSchemas), c.getPrescriber)
    .post('/prescribers', guard(), manage, validate(createPrescriberSchemas), c.createPrescriber)
    .patch('/prescribers/:id', guard(), manage, validate(updatePrescriberSchemas), c.updatePrescriber);
}
