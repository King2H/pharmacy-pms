import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  byIdSchemas,
  createCreditNoteSchemas,
  createPaymentSchemas,
  listCreditNotesSchemas,
  listInvoicesSchemas,
  listPaymentsSchemas,
  payablesController,
  payablesSchemas,
  voidSchemas,
} from './payables.controller.js';

/**
 * Supplier payables (#54) of the signed-in branch: finance pays and credits; finance and auditors (`reports.all`)
 * read. The branch always comes from the session.
 */
export function payablesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const payables = payablesController(db, limiter);
  const read = authorize('finance.manage', 'reports.all');
  const manage = authorize('finance.manage');
  return Router()
    .get('/payables', guard(), read, validate(payablesSchemas), payables.payables)
    .get('/supplier-invoices', guard(), read, validate(listInvoicesSchemas), payables.invoices)
    .get('/supplier-invoices/:id', guard(), read, validate(byIdSchemas), payables.invoice)
    .get('/supplier-payments', guard(), read, validate(listPaymentsSchemas), payables.payments)
    .get('/supplier-payments/:id', guard(), read, validate(byIdSchemas), payables.payment)
    .post('/supplier-payments', guard(), manage, validate(createPaymentSchemas), payables.pay)
    .post('/supplier-payments/:id/void', guard(), manage, validate(voidSchemas), payables.voidPayment)
    .get('/supplier-credit-notes', guard(), read, validate(listCreditNotesSchemas), payables.creditNotes)
    .post('/supplier-credit-notes', guard(), manage, validate(createCreditNoteSchemas), payables.credit)
    .post('/supplier-credit-notes/:id/void', guard(), manage, validate(voidSchemas), payables.voidCreditNote);
}
