import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { createGenericSchemas, genericsController, updateGenericSchemas } from './generics.controller.js';
import {
  createProductSchemas,
  getProductSchemas,
  listProductsSchemas,
  productsController,
  updateProductSchemas,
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
  const manage = authorize('catalog.manage');
  return Router()
    .get('/generics', guard(), generics.list)
    .post('/generics', guard(), manage, validate(createGenericSchemas), generics.create)
    .patch('/generics/:id', guard(), manage, validate(updateGenericSchemas), generics.update)
    .get('/products', guard(), validate(listProductsSchemas), products.list)
    .get('/products/:id', guard(), validate(getProductSchemas), products.get)
    .post('/products', guard(), manage, validate(createProductSchemas), products.create)
    .patch('/products/:id', guard(), manage, validate(updateProductSchemas), products.update)
    .get('/products/:id/units', guard(), validate(listUnitsSchemas), units.list)
    .post('/products/:id/units', guard(), manage, validate(createUnitSchemas), units.create)
    .patch('/products/:id/units/:unitId', guard(), manage, validate(updateUnitSchemas), units.update)
    .post('/products/:id/units/:unitId/barcodes', guard(), manage, validate(addBarcodeSchemas), units.addBarcode)
    .delete(
      '/products/:id/units/:unitId/barcodes/:barcodeId',
      guard(),
      manage,
      validate(removeBarcodeSchemas),
      units.removeBarcode,
    );
}
