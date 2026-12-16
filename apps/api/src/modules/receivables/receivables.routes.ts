import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  allocatePaymentSchemas,
  byIdSchemas,
  customerStatementSchemas,
  listPaymentsSchemas,
  receivablesController,
  receivablesSchemas,
  recordPaymentSchemas,
  voidPaymentSchemas,
} from './receivables.controller.js';

/**
 * Customer accounts. A credit customer's balance and what they may still take (#93) are read by the counter and by
 * finance; their statement by finance and report readers. Payments (#128): finance records, allocates and voids them;
 * a seller (pos.sell) takes one at the counter in their open shift and reads the ones they took, with the customer's
 * open sales to settle. Finance and report readers read the branch's payments and the receivables report.
 */
export function receivablesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const c = receivablesController(db, limiter);
  const read = authorize('finance.manage', 'reports.all');
  const readOwn = authorize('finance.manage', 'reports.all', 'pos.sell');
  const readCredit = authorize('pos.sell', 'finance.manage', 'reports.all');
  const take = authorize('finance.manage', 'pos.sell');
  const manage = authorize('finance.manage');
  return Router()
    .get('/customers/:id/credit', guard(), readCredit, validate(byIdSchemas), c.customerCredit)
    .get('/customers/:id/statement', guard(), read, validate(customerStatementSchemas), c.customerStatement)
    .get('/customers/:id/open-sales', guard(), take, validate(byIdSchemas), c.openSales)
    .get('/receivables', guard(), read, validate(receivablesSchemas), c.receivables)
    .get('/customer-payments', guard(), read, validate(listPaymentsSchemas), c.list)
    .post('/customer-payments', guard(), take, validate(recordPaymentSchemas), c.record)
    .get('/customer-payments/:id', guard(), readOwn, validate(byIdSchemas), c.get)
    .get('/customer-payments/:id/receipt', guard(), readOwn, validate(byIdSchemas), c.receipt)
    .post('/customer-payments/:id/allocations', guard(), manage, validate(allocatePaymentSchemas), c.allocate)
    .post('/customer-payments/:id/void', guard(), manage, validate(voidPaymentSchemas), c.void);
}
