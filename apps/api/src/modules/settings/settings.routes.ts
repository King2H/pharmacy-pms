import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { deleteSettingSchemas, putSettingSchemas, settingsController } from './settings.controller.js';

export function settingsRoutes(db: Queryable, guard: Guard): Router {
  const controller = settingsController(db);
  return Router()
    .get('/settings', guard(), authorize('settings.manage'), controller.list)
    .put('/settings/:key', guard(), authorize('settings.manage'), validate(putSettingSchemas), controller.put)
    .delete('/settings/:key', guard(), authorize('settings.manage'), validate(deleteSettingSchemas), controller.remove);
}
