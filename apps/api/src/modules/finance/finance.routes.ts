import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createPaymentMethodSchemas,
  listPaymentMethodsSchemas,
  paymentMethodsController,
  updatePaymentMethodSchemas,
} from './paymentMethods.controller.js';

/** Payment methods: the counter and finance read them; finance keeps them. */
export function financeRoutes(db: Queryable, guard: Guard): Router {
  const methods = paymentMethodsController(db);
  const read = authorize('finance.manage', 'pos.sell', 'reports.all');
  const manage = authorize('finance.manage');
  return Router()
    .get('/payment-methods', guard(), read, validate(listPaymentMethodsSchemas), methods.list)
    .post('/payment-methods', guard(), manage, validate(createPaymentMethodSchemas), methods.create)
    .patch('/payment-methods/:id', guard(), manage, validate(updatePaymentMethodSchemas), methods.update);
}
