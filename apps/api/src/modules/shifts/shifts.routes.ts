import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  closeShiftSchemas,
  createDrawerSchemas,
  getShiftSchemas,
  listShiftsSchemas,
  moveCashSchemas,
  openShiftSchemas,
  shiftsController,
  updateDrawerSchemas,
} from './shifts.controller.js';

/**
 * Cash drawers and shifts (#86). `shift.own` opens and works one's own shift; `day.close` keeps the drawers and
 * closes anyone's shift; `reports.all` and `reports.own_shift` read shift reports (the service narrows a cashier
 * to their own).
 */
export function shiftsRoutes(db: Queryable, guard: Guard): Router {
  const shifts = shiftsController(db);
  const work = authorize('shift.own', 'day.close');
  const read = authorize('shift.own', 'day.close', 'reports.all', 'reports.own_shift');
  return Router()
    .get('/cash-drawers', guard(), authorize('shift.own', 'day.close', 'reports.all'), shifts.drawers)
    .post('/cash-drawers', guard(), authorize('day.close'), validate(createDrawerSchemas), shifts.createDrawer)
    .patch('/cash-drawers/:id', guard(), authorize('day.close'), validate(updateDrawerSchemas), shifts.updateDrawer)
    .get('/shifts', guard(), read, validate(listShiftsSchemas), shifts.list)
    .get('/shifts/current', guard(), authorize('shift.own'), shifts.current)
    .get('/shifts/:id', guard(), read, validate(getShiftSchemas), shifts.get)
    .post('/shifts', guard(), authorize('shift.own'), validate(openShiftSchemas), shifts.open)
    .post('/shifts/:id/cash-movements', guard(), work, validate(moveCashSchemas), shifts.moveCash)
    .post('/shifts/:id/close', guard(), work, validate(closeShiftSchemas), shifts.close);
}
