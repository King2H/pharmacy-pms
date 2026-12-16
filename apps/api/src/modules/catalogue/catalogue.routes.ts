import express, { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { IMPORT_BODY_LIMIT } from '../../lib/limits.js';
import { productImportController, productImportSchemas } from './productImport.controller.js';
import {
  createGenericSchemas,
  genericsController,
  listGenericsSchemas,
  updateGenericSchemas,
} from './generics.controller.js';
import {
  createProductSchemas,
  getProductSchemas,
  listProductsSchemas,
  productsController,
  scheduleTaxCategorySchemas,
  updateProductSchemas,
  withdrawTaxCategorySchemas,
} from './products.controller.js';
import {
  addBarcodeSchemas,
  createUnitSchemas,
  listUnitsSchemas,
  removeBarcodeSchemas,
  unitsController,
  updateUnitSchemas,
} from './units.controller.js';

/** Generics, products, and their units and barcodes: every signed-in user reads them; changing them needs catalog.manage. */
export function catalogueRoutes(db: Queryable, guard: Guard): Router {
  const generics = genericsController(db);
  const products = productsController(db);
  const units = unitsController(db);
  const imports = productImportController(db);
  const manage = authorize('catalog.manage');
  // An import's rows are read only once the session and permission are checked.
  const importBody = express.json({ limit: IMPORT_BODY_LIMIT });
  return Router()
    .get('/generics', guard(), validate(listGenericsSchemas), generics.list)
    .post('/generics', guard(), manage, validate(createGenericSchemas), generics.create)
    .patch('/generics/:id', guard(), manage, validate(updateGenericSchemas), generics.update)
    .get('/products', guard(), validate(listProductsSchemas), products.list)
    .get('/products/:id', guard(), validate(getProductSchemas), products.get)
    .post('/products', guard(), manage, validate(createProductSchemas), products.create)
    .patch('/products/:id', guard(), manage, validate(updateProductSchemas), products.update)
    .get('/products/:id/tax-categories', guard(), validate(getProductSchemas), products.taxCategories)
    .post(
      '/products/:id/tax-categories',
      guard(),
      manage,
      validate(scheduleTaxCategorySchemas),
      products.scheduleTaxCategory,
    )
    .delete(
      '/products/:id/tax-categories/:changeId',
      guard(),
      manage,
      validate(withdrawTaxCategorySchemas),
      products.withdrawTaxCategory,
    )
    .get('/products/:id/units', guard(), validate(listUnitsSchemas), units.list)
    .post('/products/:id/units', guard(), manage, validate(createUnitSchemas), units.create)
    .patch('/products/:id/units/:unitId', guard(), manage, validate(updateUnitSchemas), units.update)
    .post('/imports/products/check', guard(), manage, importBody, validate(productImportSchemas), imports.check)
    .post('/imports/products', guard(), manage, importBody, validate(productImportSchemas), imports.import)
    .post('/products/:id/units/:unitId/barcodes', guard(), manage, validate(addBarcodeSchemas), units.addBarcode)
    .delete(
      '/products/:id/units/:unitId/barcodes/:barcodeId',
      guard(),
      manage,
      validate(removeBarcodeSchemas),
      units.removeBarcode,
    );
}
