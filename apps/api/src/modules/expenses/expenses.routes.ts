import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from '@pms/shared';
import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  addAttachmentSchemas,
  byIdSchemas,
  createCategorySchemas,
  expensesController,
  getAttachmentSchemas,
  listCategoriesSchemas,
  listExpensesSchemas,
  recordExpenseSchemas,
  updateCategorySchemas,
  voidExpenseSchemas,
} from './expenses.controller.js';

/**
 * Expenses (#127) of the signed-in branch: finance records and voids any; a cashier with expenses.record records
 * cash from their own drawer and sees what they recorded; finance and auditors (`reports.all`) read. Categories are
 * read by everyone who records or reads expenses and kept by finance.
 */
export function expensesRoutes(db: Queryable, guard: Guard, limiter: AttemptLimiter): Router {
  const c = expensesController(db, limiter);
  const read = authorize('finance.manage', 'reports.all');
  const record = authorize('finance.manage', 'expenses.record');
  const readOwn = authorize('finance.manage', 'reports.all', 'expenses.record');
  const manage = authorize('finance.manage');
  // The receipt is the body, read only once the session and permission are checked.
  const file = express.raw({ type: [...ATTACHMENT_MEDIA_TYPES], limit: MAX_ATTACHMENT_BYTES + 1 });
  return Router()
    .get('/expense-categories', guard(), readOwn, validate(listCategoriesSchemas), c.categories)
    .post('/expense-categories', guard(), manage, validate(createCategorySchemas), c.createCategory)
    .patch('/expense-categories/:id', guard(), manage, validate(updateCategorySchemas), c.updateCategory)
    .get('/expenses', guard(), read, validate(listExpensesSchemas), c.list)
    .get('/expenses/:id', guard(), readOwn, validate(byIdSchemas), c.get)
    .post('/expenses', guard(), record, validate(recordExpenseSchemas), c.record)
    .post('/expenses/:id/void', guard(), manage, validate(voidExpenseSchemas), c.void)
    .post('/expenses/:id/attachments', guard(), record, file, validate(addAttachmentSchemas), c.addAttachment)
    .get('/expenses/:id/attachments/:attachmentId', guard(), readOwn, validate(getAttachmentSchemas), c.getAttachment);
}
