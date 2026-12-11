import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createCustomerSchemas,
  customersController,
  getCustomerSchemas,
  listCustomersSchemas,
  updateCustomerSchemas,
} from './customers.controller.js';

/** Credit customers: the counter finds them (to sell on credit) and finance keeps them. */
export function customersRoutes(db: Queryable, guard: Guard): Router {
  const customers = customersController(db);
  const read = authorize('finance.manage', 'pos.sell', 'reports.all');
  const manage = authorize('finance.manage');
  return Router()
    .get('/customers', guard(), read, validate(listCustomersSchemas), customers.list)
    .get('/customers/:id', guard(), read, validate(getCustomerSchemas), customers.get)
    .post('/customers', guard(), manage, validate(createCustomerSchemas), customers.create)
    .patch('/customers/:id', guard(), manage, validate(updateCustomerSchemas), customers.update);
}
