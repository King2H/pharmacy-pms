import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createReferenceSchemas,
  getReferenceSchemas,
  listReferenceSchemas,
  referenceController,
  updateReferenceSchemas,
} from './reference.controller.js';

export function referenceRoutes(db: Queryable, guard: Guard): Router {
  const controller = referenceController(db);
  return Router()
    .get('/reference/:kind', guard(), validate(listReferenceSchemas), controller.list)
    .get('/reference/:kind/:id', guard(), validate(getReferenceSchemas), controller.get)
    .post('/reference/:kind', guard(), authorize('catalog.manage'), validate(createReferenceSchemas), controller.create)
    .patch(
      '/reference/:kind/:id',
      guard(),
      authorize('catalog.manage'),
      validate(updateReferenceSchemas),
      controller.update,
    );
}
