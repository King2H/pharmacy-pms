import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { IMPORT_BODY_LIMIT } from '../../lib/limits.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import {
  createSupplierSchemas,
  getSupplierSchemas,
  listSuppliersSchemas,
  supplierImportSchemas,
  suppliersController,
  updateSupplierSchemas,
} from './suppliers.controller.js';

/**
 * Suppliers: purchasing and finance read them (TIN and payment terms are commercial data); changing and importing
 * them needs purchasing.manage.
 */
export function suppliersRoutes(db: Queryable, guard: Guard): Router {
  const suppliers = suppliersController(db);
  const read = authorize('purchasing.manage', 'finance.manage');
  const manage = authorize('purchasing.manage');
  // An import's rows are read only once the session and permission are checked.
  const importBody = express.json({ limit: IMPORT_BODY_LIMIT });
  return Router()
    .get('/suppliers', guard(), read, validate(listSuppliersSchemas), suppliers.list)
    .get('/suppliers/:id', guard(), read, validate(getSupplierSchemas), suppliers.get)
    .post('/suppliers', guard(), manage, validate(createSupplierSchemas), suppliers.create)
    .patch('/suppliers/:id', guard(), manage, validate(updateSupplierSchemas), suppliers.update)
    .post(
      '/imports/suppliers/check',
      guard(),
      manage,
      importBody,
      validate(supplierImportSchemas),
      suppliers.checkImport,
    )
    .post('/imports/suppliers', guard(), manage, importBody, validate(supplierImportSchemas), suppliers.import);
}
