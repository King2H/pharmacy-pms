import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from '@pms/shared';
import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  addAttachmentSchemas,
  cancelPrescriptionSchemas,
  createPrescriptionSchemas,
  getAttachmentSchemas,
  getPrescriptionSchemas,
  listPrescriptionsSchemas,
  prescriptionsController,
  updatePrescriptionSchemas,
} from './prescriptions.controller.js';
import {
  controlledRegisterSchemas,
  dispensingHistorySchemas,
  prescriptionRegisterSchemas,
  registersController,
} from './registers.controller.js';

/**
 * Prescriptions: read with patients, entered and kept by the counter's clinical staff. The registers (#114): the
 * controlled drug register for pharmacists who handle controlled medicines and for whoever reads every report; the
 * prescription register for pharmacists and every-report readers; a patient's dispensing history with the patient.
 */
export function prescriptionsRoutes(db: Queryable, guard: Guard): Router {
  const c = prescriptionsController(db);
  const registers = registersController(db);
  const read = authorize('patients.view', 'patients.manage');
  const manage = authorize('patients.manage');
  // The file is the body, read only once the session and permission are checked; one byte past the limit is
  // enough for the service to say the file is too large.
  const file = express.raw({ type: [...ATTACHMENT_MEDIA_TYPES], limit: MAX_ATTACHMENT_BYTES + 1 });
  return Router()
    .get(
      '/controlled-register',
      guard(),
      authorize('rx.controlled', 'reports.all'),
      validate(controlledRegisterSchemas),
      registers.controlled,
    )
    .get(
      '/prescription-register',
      guard(),
      authorize('rx.dispense', 'rx.controlled', 'reports.all'),
      validate(prescriptionRegisterSchemas),
      registers.prescriptions,
    )
    .get('/patients/:id/dispensing', guard(), read, validate(dispensingHistorySchemas), registers.history)
    .get('/prescriptions', guard(), read, validate(listPrescriptionsSchemas), c.list)
    .get('/prescriptions/:id', guard(), read, validate(getPrescriptionSchemas), c.get)
    .post('/prescriptions', guard(), manage, validate(createPrescriptionSchemas), c.create)
    .put('/prescriptions/:id', guard(), manage, validate(updatePrescriptionSchemas), c.update)
    .post('/prescriptions/:id/cancel', guard(), manage, validate(cancelPrescriptionSchemas), c.cancel)
    .post('/prescriptions/:id/attachments', guard(), manage, file, validate(addAttachmentSchemas), c.addAttachment)
    .get(
      '/prescriptions/:id/attachments/:attachmentId',
      guard(),
      read,
      validate(getAttachmentSchemas),
      c.getAttachment,
    );
}
